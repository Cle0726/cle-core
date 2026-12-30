#!/usr/bin/env node
// 临时量测：长对话多久出来、切会话多久出来、回复输出时「打断」和「新建会话」点不点得动。
// 用真装好的控制页（含注入脚本）加假网关；拷到 super-pinkie 的 tools/perf/ 下运行。
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {startRealUiServer, REPO_ROOT} from '../../tests/visual/lib/real-harness.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const arg = (name, fallback) => { const at = process.argv.indexOf('--' + name); return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback; };
const controlUiDir = path.resolve(arg('control-ui', ''));
const label = arg('label', 'x');
const SESSION = 'agent:main:dashboard:perf0001';
const OTHER = 'agent:main:dashboard:other0001';

function history(turns) {
  const out = [];
  const base = Date.now() - turns * 60_000;
  for (let i = 1; i <= turns; i += 1) {
    const at = base + i * 60_000;
    out.push({role: 'user', content: [{type: 'text', text: `第 ${i} 轮：帮我看看这个模块还有什么问题，顺手整理一下。`}], timestamp: at});
    out.push({role: 'assistant', content: [
      {type: 'thinking', thinking: `先看第 ${i} 个模块的入口，再跑一遍检查。`},
      {type: 'text', text: '我先读一下代码。'},
      {type: 'toolCall', id: `h_read_${i}`, name: 'read', arguments: {path: `src/module-${i}.mjs`}},
    ], stopReason: 'toolUse', timestamp: at + 1000});
    out.push({role: 'toolResult', toolCallId: `h_read_${i}`, toolName: 'read', content: [{type: 'text', text: Array.from({length: 40}, (_, n) => `export const value${n} = compute(${n}, "module-${i}");`).join('\n')}], timestamp: at + 2000});
    out.push({role: 'assistant', content: [{type: 'text', text: `第 ${i} 轮看完了。\n\n## 结论\n\n- 入口没有问题\n- 有两处重复计算\n\n\`\`\`js\nfunction total(list) {\n  return list.reduce((sum, item) => sum + item.value, 0);\n}\n\`\`\`\n\n下一步可以把重复计算挪到一个地方。`}], stopReason: 'stop', timestamp: at + 3000});
  }
  return out;
}

// 页面脚本之前装：记发给网关的请求、按需给每个请求加延迟、假装能新建会话、记气泡出现时间和长任务。
function instrument({session, other, seed, latency}) {
  localStorage.clear(); sessionStorage.clear();
  sessionStorage.setItem('laolao:startup-home-seen', '1');
  localStorage.setItem('laolao:active-mode', 'chat');
  localStorage.setItem('laolao.workspaceMode.v1', 'chat');
  localStorage.setItem('laolao:last-session:chat', session);
  localStorage.setItem('openclaw.i18n.locale', 'zh-CN');
  const gatewayUrl = location.origin.replace(/^http/, 'ws');
  const settings = JSON.stringify({gatewayUrl, token: 'perf', sessionKey: session, lastActiveSessionKey: session, themeMode: 'light', chatShowThinking: true, navCollapsed: false, navWidth: 238});
  localStorage.setItem('openclaw.control.settings.v1', settings);
  localStorage.setItem(`openclaw.control.settings.v1:${gatewayUrl}`, settings);
  localStorage.setItem(`openclaw.control.currentGateway.v1:${gatewayUrl}`, gatewayUrl);
  window.__fakeSeedHistory = seed;
  window.__fakeExtraSessions = [{key: other, label: '另一个对话', displayName: '另一个对话', updatedAt: Date.now() - 60_000}];
  window.__sent = [];
  let Impl = window.WebSocket;
  const wrap = (Socket) => {
    if (!Socket?.prototype?._raw || Socket.__probed) return Socket;
    Socket.__probed = true;
    const send = Socket.prototype.send;
    Socket.prototype.send = function (raw) {
      const frame = JSON.parse(raw);
      window.__sent.push({at: Date.now(), method: frame.method, params: frame.params || {}});
      const pass = () => {
        if (frame.method === 'sessions.create') {
          const key = String(frame.params?.key || 'agent:main:dashboard:new0001');
          window.__fakeExtraSessions.unshift({key, label: frame.params?.label || '新会话', displayName: frame.params?.label || '新会话', updatedAt: Date.now()});
          return this._raw({type: 'res', id: frame.id, ok: true, payload: {key}});
        }
        return send.call(this, raw);
      };
      return latency && frame.method !== 'connect' ? void setTimeout(pass, latency) : pass();
    };
    return Socket;
  };
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => Impl, set: (value) => { Impl = wrap(value); }});
  window.__load = {first: 0, lastChange: 0, groups: 0};
  const count = () => {
    const n = document.querySelectorAll('.chat-thread .chat-group').length;
    if (n !== window.__load.groups) { window.__load.groups = n; window.__load.lastChange = performance.now(); }
    if (n && !window.__load.first) window.__load.first = performance.now();
  };
  new MutationObserver(count).observe(document, {childList: true, subtree: true});
  window.__long = {n: 0, ms: 0, max: 0};
  try { new PerformanceObserver((list) => { for (const e of list.getEntries()) { window.__long.n += 1; window.__long.ms += e.duration; window.__long.max = Math.max(window.__long.max, e.duration); } }).observe({type: 'longtask', buffered: true}); } catch {}
}

async function open(browser, origin, turns, latency) {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, deviceScaleFactor: 1.25, locale: 'zh-CN', serviceWorkers: 'block'});
  await context.addInitScript(instrument, {session: SESSION, other: OTHER, seed: history(turns), latency});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${origin}/chat?harnessSession=active&session=${encodeURIComponent(SESSION)}`, {waitUntil: 'commit', timeout: 120_000});
  return {context, page, errors};
}

async function settle(page, quietMs = 1500) {
  await page.waitForFunction((quiet) => window.__load?.first && !document.getElementById('laolao-splash') && performance.now() - window.__load.lastChange > quiet, quietMs, {timeout: 120_000, polling: 100});
}

const methods = (list) => list.reduce((m, e) => { const key = e.method === 'chat.history' || e.method === 'chat.startup' ? `${e.method}(${e.params.limit ?? '-'}@${e.params.offset ?? 0})` : e.method; if (/^chat\.(history|startup)/.test(e.method) || e.method === 'sessions.list') m[key] = (m[key] || 0) + 1; return m; }, {});

async function load(browser, origin, turns, latency) {
  const {context, page, errors} = await open(browser, origin, turns, latency);
  await settle(page);
  const first = await page.evaluate(() => ({first: Math.round(window.__load.first), done: Math.round(window.__load.lastChange), groups: window.__load.groups, long: window.__long, sent: window.__sent}));
  console.log('LOAD ' + JSON.stringify({label, turns, latency, firstMs: first.first, doneMs: first.done, groups: first.groups, longMs: Math.round(first.long.ms), longMax: Math.round(first.long.max), requests: methods(first.sent)}));
  // 切到另一个会话再切回来
  for (const [name, key] of [['switch', OTHER], ['back', SESSION]]) {
    await page.waitForTimeout(1500);
    const tail = key.split(':').pop();
    const link = page.locator(`aside a[href*="${tail}"]`).first();
    if (!(await link.count())) { console.log('LOAD ' + JSON.stringify({label, turns, latency, name, missing: 'no sidebar link'})); break; }
    const at = await page.evaluate(() => { window.__sent.length = 0; window.__long = {n: 0, ms: 0, max: 0}; window.__load.first = 0; window.__load.groups = -1; return performance.now(); });
    await link.evaluate((el) => el.click());   // 产品自己的会话列表盖在原生链接上，这里直接触发点击
    await settle(page);
    const r = await page.evaluate((from) => ({first: Math.round(window.__load.first - from), done: Math.round(window.__load.lastChange - from), groups: window.__load.groups, long: window.__long, sent: window.__sent}), at);
    console.log('LOAD ' + JSON.stringify({label, turns, latency, name, firstMs: r.first, doneMs: r.done, groups: r.groups, longMs: Math.round(r.long.ms), requests: methods(r.sent)}));
  }
  if (errors.length) console.log('PAGEERRORS ' + JSON.stringify(errors.slice(0, 4)));
  await context.close();
}

function streamReply(page, pieces, everyMs) {
  return page.evaluate(async ({count, gap}) => {
    const fake = window.__fake;
    const runId = 'probe-' + Date.now();
    const emit = (event, payload) => { for (const socket of fake.state.sockets) socket._event(event, {sessionKey: fake.SK, agentId: 'main', runId, seq: 0, ...payload}); };
    fake.state.activeRuns.add(runId);
    emit('agent', {stream: 'lifecycle', ts: Date.now(), data: {phase: 'start'}});
    emit('sessions.changed', {phase: 'start', ts: Date.now(), hasActiveRun: true, activeRunIds: [runId], status: 'running'});
    let full = '';
    for (let i = 0; i < count; i += 1) {
      const delta = i % 12 === 0 ? `\n\n## 第 ${i / 12 + 1} 部分\n\n` : `这是第 ${i} 段说明，里面有 \`code_${i}\` 和一些**重点**内容。`;
      full += delta;
      const message = {role: 'assistant', content: [{type: 'text', text: full}], timestamp: Date.now()};
      emit('chat', {state: 'delta', deltaText: delta, message});
      emit('agent', {stream: 'assistant', ts: Date.now(), data: {text: full, delta}});
      await new Promise((resolve) => setTimeout(resolve, gap));
    }
    fake.state.activeRuns.delete(runId);
  }, {count: pieces, gap: everyMs});
}

// 按用户的点法：在按钮所在的位置用鼠标点，不等它变得可点。
async function clickAt(page, selector) {
  const node = page.locator(selector).first();
  if (!(await node.count())) return {missing: true};
  const box = await node.boundingBox();
  if (!box) return {hidden: true};
  const state = await node.evaluate((el) => ({disabled: el.disabled === true, title: el.getAttribute('title') || el.closest('openclaw-tooltip')?.content || ''}));
  const at = Date.now();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  return {at, ...state};
}

async function sentAfter(page, method, at, waitMs) {
  try {
    const hit = await page.waitForFunction(({m, from}) => window.__sent.find((e) => e.method === m && e.at >= from) || null, {m: method, from: at}, {timeout: waitMs, polling: 50});
    return await hit.jsonValue();
  } catch { return null; }
}

async function buttons(browser, origin, turns) {
  const {context, page, errors} = await open(browser, origin, turns, 0);
  await settle(page, 4000);
  const idle = await page.locator('.sidebar-new-session').first().evaluate((el) => el.disabled === true).catch(() => null);
  const running = streamReply(page, 160, 100).catch(() => {});
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    window.__samples = [];
    window.__frames = [];
    const tick = (t) => { window.__frames.push(t); if (window.__frames.length < 100000) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    window.__sampler = setInterval(() => { const b = document.querySelector('.sidebar-new-session'); window.__samples.push(b ? b.disabled : null); }, 100);
  });
  const stops = [];
  for (let i = 0; i < 4; i += 1) {
    const click = await clickAt(page, '.chat-send-btn--stop');
    if (!click.at) { stops.push(click); break; }
    const hit = await sentAfter(page, 'chat.abort', click.at, 8000);
    stops.push(hit ? hit.at - click.at : 'no chat.abort');
    await page.waitForTimeout(1200);
  }
  const stats = await page.evaluate(() => {
    const gaps = window.__frames.slice(1).map((t, i) => t - window.__frames[i]).sort((a, b) => a - b);
    const at = (q) => gaps.length ? Math.round(gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))]) : 0;
    return {frames: window.__frames.length, p95: at(.95), max: at(1), samples: window.__samples.length, disabled: window.__samples.filter((v) => v === true).length};
  });
  const click = await clickAt(page, '.sidebar-new-session');
  let created = null, url = '';
  if (click.at) {
    created = await sentAfter(page, 'sessions.create', click.at, 6000);
    await page.waitForTimeout(3000);
    url = decodeURIComponent(new URL(page.url()).searchParams.get('session') || '');
  }
  const after = await page.evaluate(() => ({groups: document.querySelectorAll('.chat-thread .chat-group').length, stop: Boolean(document.querySelector('.chat-send-btn--stop'))}));
  console.log('BUTTONS ' + JSON.stringify({label, turns, idleDisabled: idle, stopClickToAbortMs: stops, duringReply: stats,
    newSession: {disabled: click.disabled, title: click.title, requestAfterMs: created ? created.at - click.at : null, params: created ? Object.keys(created.params).sort() : null, parent: created?.params?.parentSessionKey || null, url, groupsAfter: after.groups, stopShownAfter: after.stop}}));
  if (errors.length) console.log('PAGEERRORS ' + JSON.stringify(errors.slice(0, 4)));
  await running;
  await context.close();
}

const server = await startRealUiServer({controlUiDir, repoRoot: REPO_ROOT, ports: [0]});
const browser = await chromium.launch({headless: true});
try {
  const only = arg('only', 'load,buttons').split(',');
  if (only.includes('load')) for (const turns of [40, 120]) for (const latency of [0, 300]) await load(browser, server.origin, turns, latency).catch((error) => console.log('FAIL ' + JSON.stringify({label, turns, latency, error: String(error).slice(0, 300)})));
  if (only.includes('buttons')) for (const turns of [2, 40]) await buttons(browser, server.origin, turns).catch((error) => console.log('FAIL ' + JSON.stringify({label, turns, error: String(error).slice(0, 300)})));
} finally {
  await browser.close();
  await server.close();
}
