// PINKIE-any.js against the shapes real school systems come in, in a real browser. The model's answer is given here:
// what is tested is finding the table, taking it apart, and refusing what the page does not say.
//   PLAYWRIGHT_ROOT=<folder with node_modules/playwright> node --test any-school.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), assets = path.join(here, '../assets/kebiao');
const {chromium} = createRequire(path.join(process.env.PLAYWRIGHT_ROOT || here, 'x.js'))('playwright');
const read = name => fs.readFileSync(path.join(assets, name), 'utf8');
const script = `${read('bridge.js')}\n(function(){\n${read('scripts/PINKIE-any.js')}\n})();`;
let browser;
before(async () => { browser = await chromium.launch(process.env.BROWSER_CHANNEL ? {channel: process.env.BROWSER_CHANNEL} : {}); });
after(() => browser?.close());

async function visit(t, pages, {answer, menu = () => null, agree = true, ms = 9000, until = 'done'} = {}) {
  const page = await browser.newPage({viewport: {width: 1000, height: 900}});
  t.after(() => page.close());
  const said = [], waiting = [];
  await page.exposeFunction('hear', raw => {
    const {action, id, data} = JSON.parse(raw);
    said.push({action, ...data});
    const reply = action === 'menu' ? menu(data.text) : action === 'read' ? answer(data.text) : action === 'check' ? agree : true;
    if (id) waiting.push(page.evaluate(([i, v]) => window.pinkieTimetableAnswer(i, true, v), [id, reply]).catch(() => {}));
  });
  await page.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  await page.route('**/*', route => {
    const body = pages[new URL(route.request().url()).pathname];
    return body ? route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!DOCTYPE html>${body}`}) : route.fulfill({status: 404, body: ''});
  });
  page.on('load', () => page.evaluate(script).catch(() => {}));
  await page.goto('http://school.test/');
  const end = Date.now() + ms;
  while (Date.now() < end && !said.some(one => one.action === until)) await new Promise(resolve => setTimeout(resolve, 100));
  const one = name => said.find(item => item.action === name);
  return {said, table: one('read')?.text || '', check: one('check'), courses: JSON.parse(one('courses')?.json || 'null'), slots: JSON.parse(one('slots')?.json || 'null'), toasts: said.filter(item => item.action === 'toast').map(item => item.text), page};
}

const HEAD = '<tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th><th>星期六</th><th>星期日</th></tr>';
const TABLE = `<table border=1>${HEAD}
<tr><td>第一节<br>08:00-08:45</td><td rowspan=2><div>高等数学★</div><div style="display:none">高等数学★<br>张伟<br>1-16周(单)<br>教三-201</div></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
<tr><td>第二节<br>08:55-09:40</td><td></td><td>大学英语<br>李敏<br>1-16周<br>外语楼302</td><td></td><td></td><td></td><td></td></tr></table>`;
const ANSWER = JSON.stringify({courses: [
  {name: '高等数学★', teacher: '张伟', room: '教三-201', day: 1, from: 1, to: 2, weeks: '1-16周(单)'},
  {name: '大学英语', teacher: '李敏', room: '外语楼302', day: 3, from: 2, to: 2, weeks: '1-16周'},
], slots: [{number: 1, start: '08:00', end: '08:45'}, {number: 2, start: '08:55', end: '09:40'}]});

test('a table inside a frame, opened from the menu, with the details hidden in the cell', async t => {
  const seen = await visit(t, {
    '/': '<a href="#" onclick="return false">班级课表查询</a><a href="#" onclick="document.querySelector(\'iframe\').src=\'/kb\';return false">我的课表</a><iframe width=900 height=500></iframe>',
    '/kb': TABLE,
  }, {answer: text => { assert.match(text, /张伟 \/ 1-16周\(单\) \/ 教三-201/); return '好的：```json\n' + ANSWER + '\n```'; }});
  assert.equal(seen.courses.length, 2, JSON.stringify(seen.toasts));
  assert.deepEqual(seen.courses[0], {name: '高等数学', teacher: '张伟', position: '教三-201', day: 1, weeks: [1, 3, 5, 7, 9, 11, 13, 15], startSection: 1, endSection: 2});
  assert.equal(seen.slots.length, 2);
  assert.match(seen.check.text, /周一 1-2节 {2}高等数学 {2}教三-201/);
});

test('a menu entry that loads a new page', async t => {
  const seen = await visit(t, {'/': '<ul><li><a href="/kb">学生课表查询</a></li></ul>', '/kb': TABLE}, {answer: () => ANSWER});
  assert.equal(seen.courses?.length, 2, JSON.stringify(seen.toasts));
});

test('a week drawn with boxes', async t => {
  const day = (n, name) => `<div style="position:absolute;left:${60 + n * 120}px;top:0;width:120px;height:30px">${name}</div>`;
  const box = (n, y, h, text) => `<div style="position:absolute;left:${62 + n * 120}px;top:${y}px;width:112px;height:${h}px"><p>${text.join('</p><p>')}</p></div>`;
  const seen = await visit(t, {'/': `<div style="position:relative;height:700px">${['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((name, n) => day(n, name)).join('')}
    ${[1, 2, 3, 4].map(n => `<div style="position:absolute;left:0;top:${n * 60 - 20}px;width:50px;height:58px">${n}</div>`).join('')}
    ${box(1, 40, 118, ['数据结构', '1-12周', '实验楼105'])}${box(4, 160, 118, ['体育', '操场'])}</div>`},
  {answer: text => {
    assert.match(text, /星期二 \| 高度 \d+-\d+ \| 数据结构 \/ 1-12周 \/ 实验楼105/);
    assert.match(text, /星期五 \| [^\n]*体育/);
    return JSON.stringify({courses: [{name: '数据结构', room: '实验楼105', day: 2, from: 1, to: 2, weeks: '1-12周'}, {name: '体育', room: '操场', day: 5, from: 3, to: 4, weeks: ''}], slots: []});
  }});
  assert.deepEqual(seen.courses?.map(course => [course.name, course.day, course.weeks.length]), [['数据结构', 2, 12], ['体育', 5, 0]], JSON.stringify(seen.toasts));
});

test('one class a line', async t => {
  const seen = await visit(t, {'/': '<table><tr><th>课程名称</th><th>教师</th><th>上课时间</th><th>地点</th></tr><tr><td>大学物理</td><td>陈涛</td><td>周五 3-4节 1-16周</td><td>教一-阶梯1</td></tr></table>'},
    {answer: () => JSON.stringify({courses: [{name: '大学物理', teacher: '陈涛', room: '教一-阶梯1', day: 5, from: 3, to: 4, weeks: '1-16周'}], slots: []})});
  assert.equal(seen.courses?.[0].position, '教一-阶梯1', JSON.stringify(seen.toasts));
});

test('what the page does not say is not kept: invented classes, wrong days, made-up rooms and hours', async t => {
  const seen = await visit(t, {'/': TABLE}, {answer: () => JSON.stringify({courses: [
    {name: '大学英语', teacher: '王芳', room: '教九-999', day: 3, from: 2, to: 2, weeks: '1-16周'},
    {name: '高等数学', day: 2, from: 1, to: 2}, {name: '量子力学', day: 1, from: 1, to: 2}, {name: '大学英语', day: 3, from: 0, to: 0},
  ], slots: [{number: 1, start: '07:30', end: '08:15'}, {number: 2, start: '08:20', end: '09:05'}]})});
  assert.deepEqual(seen.courses.map(course => [course.name, course.teacher, course.position]), [['大学英语', '', '']]);
  assert.equal(seen.slots, null);
  assert.match(seen.check.text, /另有 3 条和网页对不上/);
});

test('nothing is kept when the user says no, or when the model answers nonsense', async t => {
  const no = await visit(t, {'/': TABLE}, {answer: () => ANSWER, agree: false, ms: 4000});
  assert.equal(no.courses, null);
  assert.equal(no.said.filter(one => one.action === 'read').length, 1, 'the same table is not read twice');
  const nonsense = await visit(t, {'/': TABLE}, {answer: () => '抱歉，我不能处理。', ms: 4000});
  assert.equal(nonsense.courses, null);
  assert.ok(nonsense.toasts.some(text => /没读懂/.test(text)));
});

test('a page without a timetable: no wrong doors, no model, and the user is told what to do', async t => {
  let read = 0;
  const seen = await visit(t, {'/': `<a href="/other">班级课表</a><a href="/other">教室课表</a><a href="/other">成绩查询</a><table>${HEAD}<tr><td>第一节</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr></table>`, '/other': '走错了'}, {answer: () => { read++; return ANSWER; }, ms: 10_500});
  assert.equal(read, 0);
  assert.equal(new URL(seen.page.url()).pathname, '/');
  assert.ok(seen.toasts.some(text => /打开有课表的那一页/.test(text)));
});

test('SSO account page with collapsed hamburger menu auto-expands into academic portal and extracts timetable', async t => {
  const seen = await visit(t, {
    '/': `<header style="display:flex;align-items:center;height:48px">
      <button id="menu-toggle" class="hamburger" aria-label="菜单" style="width:36px;height:36px" onclick="document.getElementById('drawer').style.display='block'">☰</button>
    </header>
    <div id="drawer" style="display:none"><a href="/portal">教务系统</a></div>
    <main><h1>账号管理</h1><p>手机号绑定</p></main>`,
    '/portal': '<nav><a href="/kb">我的课表</a></nav>',
    '/kb': TABLE,
  }, {answer: () => ANSWER, ms: 12_000});
  assert.equal(seen.courses?.length, 2, JSON.stringify(seen.toasts));
});

test('PINKIE-zhengfang on an SSO landing page opens collapsed menu or asks native for portal instead of stopping immediately', async t => {
  const zfScript = `${read('bridge.js')}\n(function(){\n${read('scripts/PINKIE-zhengfang.js')}\n})();`;

  // Case 1: SSO landing page with hidden menu link to Zhengfang navigates into it.
  const page1 = await browser.newPage({viewport: {width: 400, height: 800}});
  t.after(() => page1.close());
  const events1 = [];
  await page1.exposeFunction('hearZf1', raw => events1.push(JSON.parse(raw)));
  await page1.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hearZf1(m)};');
  await page1.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/personalInfo/personCenter/index.html') {
      return route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!DOCTYPE html>
        <header><button class="menu-btn" aria-label="菜单" style="width:36px;height:36px" onclick="document.getElementById('nav').style.display='block'">☰</button></header>
        <div id="nav" style="display:none"><a href="/jwglxt/xtgl/index_initMenu.html">教务系统</a></div>`});
    }
    if (u.pathname === '/jwglxt/xtgl/index_initMenu.html') {
      return route.fulfill({contentType: 'text/html; charset=utf-8', body: '<!DOCTYPE html><div>已进入教务系统</div>'});
    }
    return route.fulfill({status: 404, body: ''});
  });
  await page1.goto('http://authserver.demo.edu.cn/personalInfo/personCenter/index.html');
  await Promise.all([
    page1.waitForURL('**/jwglxt/xtgl/index_initMenu.html', {timeout: 5000}),
    page1.evaluate(zfScript),
  ]);
  assert.ok(events1.some(e => e.action === 'toast' && /教务系统/.test(e.data?.text || '')));

  // Case 2: SSO landing page without any portal link asks native via needPortal.
  const page2 = await browser.newPage({viewport: {width: 400, height: 800}});
  t.after(() => page2.close());
  const events2 = [];
  await page2.exposeFunction('hearZf2', raw => events2.push(JSON.parse(raw)));
  await page2.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hearZf2(m)};');
  await page2.route('**/*', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: '<!DOCTYPE html><main><h1>账号管理</h1><button>更换绑定</button></main>'}));
  await page2.goto('http://authserver.demo.edu.cn/personalInfo/personCenter/index.html');
  await page2.evaluate(zfScript);
  assert.ok(events2.some(e => e.action === 'needPortal'), JSON.stringify(events2));
  assert.ok(!events2.some(e => e.action === 'toast' && e.data?.text === '请打开教务系统'));
});

test('browser mode: public homepage → sign-in → SPA dashboard, without form contents or duplicate starts', async t => {
  const schools = JSON.parse(read('schools.json')).schools;
  const school = schools.find(s => s.id === 'LZZY');
  const originals = JSON.parse(fs.readFileSync(path.join(here, '../pinkie.json'), 'utf8'));
  assert.deepEqual(school, originals.find(s => s.id === school.id));
  assert.equal(school.adapters[0].url, 'https://zfjw.lzzy.net/sso/jziotlogin');
  assert.equal(school.adapters[0].script, 'PINKIE-any.js');
  const page = await browser.newPage();
  t.after(() => page.close());
  const events = [];
  await page.exposeFunction('hear', raw => events.push(JSON.parse(raw)));
  await page.addInitScript('window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  await page.addInitScript(read('portal-session.js'));
  await page.route('**/*', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: '<script>Array.prototype.some = function (f) { return !!f.call(window, 0, this[0], this); };</script><main>官网首页<a>教务系统</a></main>'}));
  await page.goto(school.adapters[0].url);
  await page.evaluate(() => { document.body.innerHTML = '<div class="qrcode">扫码登录</div><input type="tel" value="not-for-bridge">'; });
  await page.waitForFunction(() => window.pinkieSignInRequired);
  await page.evaluate(() => window.pinkieFindSchedule());
  await page.evaluate(() => { document.body.innerHTML = '<div>安全退出</div><a>教学服务</a>'; });
  await page.waitForFunction(() => !window.pinkieSignInRequired);
  await page.evaluate(() => window.pinkieFindSchedule());
  await page.waitForTimeout(100);
  assert.deepEqual(events, ['portal', 'qr', 'clear'].map(action => ({action, data: {}})));
});

test('campus SSO shortcut: a login redirect stays idle until the dashboard, then finds the table in the same tab', async t => {
  const school = JSON.parse(read('schools.json')).schools.find(s => s.id === 'LZZY');
  const page = await browser.newPage();
  t.after(() => page.close());
  const events = [], checks = [];
  const start = 'https://teach.school.test' + new URL(school.adapters[0].url).pathname;
  const login = 'https://auth.school.test/demo';
  const dashboard = 'https://teach.school.test/student';
  await page.route('**/*', route => {
    const url = route.request().url();
    const html = {
      [start]: '<script>location.replace("' + login + '")</script>',
      [login]: '<h1>短信登录</h1><input autocomplete="one-time-code"><a href="' + dashboard + '">模拟登录成功</a>',
      [dashboard]: '<a href="/kb">我的课表</a>',
      'https://teach.school.test/kb': TABLE,
    }[url];
    return html ? route.fulfill({contentType: 'text/html; charset=utf-8', body: html}) : route.abort();
  });
  await page.exposeFunction('hear', raw => {
    const {action, data, id} = JSON.parse(raw);
    events.push(action);
    if (action === 'clear') page.evaluate(script).catch(() => {});
    if (action === 'read') {
      checks.push(data.text);
      page.evaluate(([key, answer]) => window.pinkieTimetableAnswer(key, true, answer), [id, ANSWER]).catch(() => {});
    }
  });
  await page.addInitScript('window.pinkieTimetable = {postMessage: raw => window.hear(raw)};');
  await page.addInitScript(read('portal-session.js'));
  await page.goto(start);
  await page.waitForURL(login, {timeout: 5000});
  await page.waitForFunction(() => window.pinkieSignInRequired, null, {timeout: 5000});
  assert.equal(page.url(), login);
  assert.deepEqual(events.filter(action => action !== 'waiting'), ['form']);
  await page.getByText('模拟登录成功').click();
  const until = Date.now() + 9000;
  while (Date.now() < until && !events.includes('check')) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(page.url(), 'https://teach.school.test/kb');
  assert.ok(events.includes('check'));
  assert.equal(checks.length, 1);
  assert.match(checks[0], /高等数学/);
  assert.doesNotMatch(checks[0], /登录|https?:/);
});

test('a model chooses only among school menu labels and cannot send the browser to an arbitrary URL', async t => {
  const pages = {
    '/': '<a href="/apps?ticket=private">应用中心</a><a href="/study">教学服务</a><button>注销</button><a href="/delete">删除课表</a>',
    '/study': '<a href="/table">我的课表</a>', '/table': TABLE, '/apps': TABLE,
  };
  const seen = await visit(t, pages, {menu: labels => {
    assert.equal(labels, '应用中心|教学服务');
    return '教学服务';
  }, answer: () => ANSWER});
  assert.equal(new URL(seen.page.url()).pathname, '/table');
  assert.equal(seen.courses.length, 2);
  const rejected = await visit(t, pages, {menu: () => 'https://unrelated.invalid/', answer: () => ANSWER});
  assert.equal(new URL(rejected.page.url()).pathname, '/apps');
});

test('the background proposal already has a validated term, times, and even a two-character course', async t => {
  const short = '<table>' + HEAD + '<tr><td>第一节 8:00-8:45</td><td>高数</td></tr></table>';
  const model = end => JSON.stringify({courses: [{name: '高数', day: 1, from: 1, to: 1}], slots: [{number: 1, start: '08:00', end}]});
  const seen = await visit(t, {'/': '<div>开学日期：2027年3月1日</div>' + short},
    {answer: () => model('08:45'), agree: false, until: 'check'});
  assert.equal(seen.check.semesterStart, '2027-03-01');
  assert.deepEqual(JSON.parse(seen.check.slots), [{number: 1, startTime: '08:00', endTime: '08:45'}]);
  assert.equal(seen.courses, null);
  const bad = await visit(t, {'/': '<div>开学日期：2027年2月30日</div>' + short},
    {answer: () => model('08:59'), agree: false, until: 'check'});
  assert.equal(bad.check.semesterStart, '');
  assert.deepEqual(JSON.parse(bad.check.slots), []);
});

test('Zhengfang mobile dashboard: skips heading, logo, and news link, opens hamburger -> dropdown -> javascript:void(0) timetable menu via window.open', async t => {
  const page = await browser.newPage({viewport: {width: 408, height: 640}});
  t.after(() => page.close());
  const said = [], visited = [];
  await page.exposeFunction('hear', raw => {
    const {action, id, data} = JSON.parse(raw);
    said.push({action, ...data});
    const reply = action === 'read' ? ANSWER : action === 'check' ? true : true;
    if (id) page.evaluate(([i, v]) => window.pinkieTimetableAnswer(i, true, v), [id, reply]).catch(() => {});
  });
  await page.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  // Emulate Android SchoolPage.onCreateWindow / iOS SchoolSite.createWebViewWith opening popups in the same WebView.
  await page.addInitScript('window.open = function (u) { location.href = u; return window; };');
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    visited.push(u.pathname + u.search);
    if (u.pathname === '/xtgl/index_initMenu.html') {
      return route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!DOCTYPE html>
        <header style="height:80px">
          <a class="navbar-brand" href="#">某大学教务管理系统</a>
          <button id="cd_btn" class="navbar-toggle" style="width:40px;height:30px" onclick="document.getElementById('nav').style.display='block'">功能菜单</button>
        </header>
        <ul id="nav" style="display:none">
          <li class="dropdown">
            <a id="drop1" class="dropdown-toggle" href="#" onclick="document.getElementById('sub').style.display='block';return false">信息查询</a>
            <ul id="sub" style="display:none">
              <li><a href="javascript:void(0);" onclick="window.open('/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default'); return false;">个人课表查询</a></li>
            </ul>
          </li>
        </ul>
        <section><div class="panel-heading">我的应用</div></section>
        <section><h5>通知</h5><a href="/xtgl/xwck_cxMoreXwList.html">更多</a></section>
        <section><h5>课表</h5></section>`});
    }
    if (u.pathname === '/kbcx/xskbcx_cxXskbcxIndex.html' && u.searchParams.get('gnmkdm') === 'N2151') {
      return route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!DOCTYPE html><h1>个人课表查询</h1>${TABLE}`});
    }
    return route.fulfill({status: 404, body: 'not found'});
  });
  page.on('load', () => page.evaluate(script).catch(() => {}));
  await page.goto('http://school.test/xtgl/index_initMenu.html');
  const end = Date.now() + 14_000;
  while (Date.now() < end && !said.some(one => one.action === 'done')) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(!visited.some(p => p.includes('xwck_cxMoreXwList')), 'must never click news list: ' + JSON.stringify(visited));
  assert.equal(page.url(), 'http://school.test/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default');
  const courses = JSON.parse(said.find(one => one.action === 'courses')?.json || 'null');
  assert.equal(courses?.length, 2, JSON.stringify(said));
});

test('Zhengfang dashboard widget shortcut (...更多 with xskbcx onclick) opens timetable instead of news 更多', async t => {
  const seen = await visit(t, {
    '/': `<section><h5>通知</h5><a href="/xtgl/xwck_cxMoreXwList.html">更多</a></section>
          <section><h5>课表</h5><a href="javascript:void(0);" onclick="location.href='/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151'; return false;">...更多</a></section>`,
    '/xtgl/xwck_cxMoreXwList.html': '<h1>新闻列表</h1>',
    '/kbcx/xskbcx_cxXskbcxIndex.html': TABLE,
  }, {answer: () => ANSWER, ms: 9000});
  assert.equal(new URL(seen.page.url()).pathname, '/kbcx/xskbcx_cxXskbcxIndex.html');
  assert.equal(seen.courses?.length, 2, JSON.stringify(seen.toasts));
});

test('week-by-week timetable passes selected week number and switches to target next week ahead of time', async t => {
  const weekly = `<select id="zc" onchange="document.getElementById('cell').innerHTML=this.value==='6'?'概率论<br>教一-102':'高等数学<br>教三-201'">
      <option value="5" selected>第5周</option>
      <option value="6">第6周</option>
    </select>
    <table>${HEAD}<tr><td>第一节</td><td id="cell">高等数学<br>教三-201</td><td></td><td></td><td></td><td></td><td></td><td></td></tr></table>`;
  const seen = await visit(t, {'/': weekly}, {
    answer: text => {
      assert.match(text, /^当前周次：第5周\n/);
      return JSON.stringify({courses: [{name: '高等数学', room: '教三-201', day: 1, from: 1, to: 1, weeks: ''}], slots: []});
    },
  });
  // Even if the model omits weeks, single-week pages keep only that week rather than the whole semester.
  assert.deepEqual(seen.courses?.[0].weeks, [5], JSON.stringify(seen.toasts));

  const page = await browser.newPage();
  t.after(() => page.close());
  const said = [];
  await page.exposeFunction('hear', raw => {
    const {action, id, data} = JSON.parse(raw);
    said.push({action, ...data});
    const reply = action === 'read'
      ? JSON.stringify({courses: [{name: '概率论', room: '教一-102', day: 1, from: 1, to: 1, weeks: ''}], slots: []})
      : true;
    if (id) page.evaluate(([i, v]) => window.pinkieTimetableAnswer(i, true, v), [id, reply]).catch(() => {});
  });
  await page.addInitScript('if (window.top === window) { window.pinkieTimetable = {postMessage: m => window.hear(m)}; window.pinkieTargetWeek = 6; }');
  await page.route('**/*', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!DOCTYPE html>${weekly}`}));
  page.on('load', () => page.evaluate(script).catch(() => {}));
  await page.goto('http://school.test/');
  const end = Date.now() + 10_000;
  while (Date.now() < end && !said.some(one => one.action === 'done')) await new Promise(resolve => setTimeout(resolve, 100));
  const readText = said.find(one => one.action === 'read')?.text || '';
  assert.match(readText, /^当前周次：第6周\n/);
  const courses = JSON.parse(said.find(one => one.action === 'courses')?.json || 'null');
  assert.equal(courses?.[0]?.name, '概率论');
  assert.deepEqual(courses?.[0]?.weeks, [6]);
});

test('portal-session detects Zhengfang text-until-focus password login form with hidden decoy and broken Array.prototype.some', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const actions = [];
  await page.exposeFunction('hear', raw => actions.push(JSON.parse(raw).action));
  await page.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  await page.addInitScript(read('portal-session.js'));
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!DOCTYPE html><script>Array.prototype.some = function (f) { return !!f.call(window, 0, this[0], this); };</script>
      <h2>教务系统登录</h2>
      <form method="post" action="/other/login">
        <input type="password" style="display:none">
        <input type="text" name="yhm" id="yhm" aria-label="学号" placeholder="学号">
        <input type="text" name="mm" id="mm" aria-label="密码" placeholder="密码" onfocus="this.type='password'">
        <button type="button">登 录</button>
      </form>`,
  }));
  await page.goto('http://school.test/other/kb');
  const end = Date.now() + 5_000;
  while (Date.now() < end && !actions.includes('form')) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(actions, ['form']);
});

test('Zhengfang xskbcx page whose grid DOM hides weeks/rooms/sections reads exact per-week JSON, calendar, and bell slots', async t => {
  const page = await browser.newPage({viewport: {width: 408, height: 640}});
  t.after(() => page.close());
  const said = [];
  await page.exposeFunction('hear', raw => {
    const {action, id, data} = JSON.parse(raw);
    said.push({action, ...data});
    if (id) page.evaluate(([i, v]) => window.pinkieTimetableAnswer(i, true, v), [id, true]).catch(() => {});
  });
  await page.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/kbcx/xskbcx_cxXskbcxIndex.html') {
      // Exact Zhengfang mobile DOM shape: #kbgrid_table_0 only prints course names inside rowspan=5 cells with no weeks/rooms.
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!DOCTYPE html>
          <select id="xnm"><option value="2026" selected>2026-2027</option></select>
          <select id="xqm"><option value="3" selected>1</option></select>
          <table id="kbgrid_table_0">
            <tr><th>时间段</th><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th></tr>
            <tr><td rowspan="5">上午</td><td>1</td><td rowspan="5"><div class="timetable_con"><span class="title">高等数学</span><p>公必</p></div><div class="timetable_con"><span class="title">大学物理</span><p>专必</p></div></td><td></td><td></td><td></td><td></td></tr>
          </table>`,
      });
    }
    if (u.pathname === '/kbcx/xskbcx_cxXsgrkb.html') {
      return route.fulfill({
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          kbList: [
            {kcmc: '高等数学', xm: '张伟', cdmc: '教三-201', xqj: '1', jcs: '1-2', zcd: '第13周', xqh_id: '15225'},
            {kcmc: '大学物理', xm: '陈涛', cdmc: '教一-105', xqj: '1', jcs: '1-4', zcd: '14-18周', xqh_id: '15225'},
          ],
        }),
      });
    }
    if (u.pathname === '/kbcx/xskbcxZccx_cxZcByXnxq.html') {
      return route.fulfill({
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify([{zs: '1', zsmc: '1', rq: '2026-09-03/2026-09-06'}]),
      });
    }
    if (u.pathname === '/kbcx/xskbcx_cxRjc.html') {
      return route.fulfill({
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify([
          {jcmc: '1', qssj: '08:20', jssj: '09:00'},
          {jcmc: '2', qssj: '09:05', jssj: '09:45'},
          {jcmc: '3', qssj: '10:05', jssj: '10:45'},
          {jcmc: '4', qssj: '10:50', jssj: '11:30'},
        ]),
      });
    }
    return route.fulfill({status: 404, body: 'not found'});
  });
  page.on('load', () => page.evaluate(script).catch(() => {}));
  await page.goto('http://school.test/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default');
  const end = Date.now() + 8_000;
  while (Date.now() < end && !said.some(one => one.action === 'done')) await new Promise(resolve => setTimeout(resolve, 100));
  const check = said.find(one => one.action === 'check');
  assert.ok(check, JSON.stringify(said));
  assert.equal(check.semesterStart, '2026-09-03');
  const slots = JSON.parse(check.slots);
  assert.equal(slots.length, 4);
  assert.equal(slots[0].startTime, '08:20');
  const courses = JSON.parse(said.find(one => one.action === 'courses')?.json || 'null');
  assert.equal(courses?.length, 2);
  assert.deepEqual(courses[0].weeks, [13]);
  assert.equal(courses[0].startSection, 1);
  assert.equal(courses[0].endSection, 2);
  assert.equal(courses[0].position, '教三-201');
  assert.deepEqual(courses[1].weeks, [14, 15, 16, 17, 18]);
  assert.equal(courses[1].endSection, 4);
});

test('portal-session captures trusted password sign-in, auto-fills on same origin only, and never captures SMS OTP forms', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const events = [];
  await page.exposeFunction('hear', raw => events.push(JSON.parse(raw)));
  await page.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  await page.addInitScript(read('portal-session.js'));
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/sms') {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!DOCTYPE html><h2>短信登录</h2><form onsubmit="return false">
          <input type="tel" id="phone" placeholder="手机号"><input type="text" id="otp" autocomplete="one-time-code" placeholder="验证码">
          <button id="go">登 录</button></form>`,
      });
    }
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><script>Array.prototype.some = function (f) { return !!f.call(window, 0, this[0], this); };</script>
        <h2>教务系统登录</h2><form onsubmit="window.__submitted = true; return false">
        <input type="password" style="display:none">
        <input type="text" id="yhm" placeholder="学号">
        <input type="text" id="mm" placeholder="密码" onfocus="this.type='password'">
        <button id="submit" type="submit">登 录</button></form>`,
    });
  });
  // 1. SMS OTP form must never emit signin.
  await page.goto('http://school.test/sms');
  await page.fill('#phone', '13800138000');
  await page.fill('#otp', '123456');
  await page.click('#go');
  await page.waitForTimeout(100);
  assert.ok(!events.some(e => e.action === 'signin'), JSON.stringify(events));

  // 2. Trusted password submit emits signin, and pinkieFillSignIn only fills matching origin.
  events.length = 0;
  await page.goto('http://school.test/login');
  await page.fill('#yhm', '20250001');
  await page.fill('#mm', 'demo-pass');
  await page.click('#submit');
  await page.waitForTimeout(100);
  const signin = events.find(e => e.action === 'signin');
  assert.deepEqual(signin, {action: 'signin', data: {name: '20250001', secret: 'demo-pass'}});

  await page.fill('#yhm', '');
  await page.fill('#mm', '');
  await page.evaluate(() => window.pinkieFillSignIn('http://other.invalid', 'wrong', 'wrong', true));
  assert.equal(await page.inputValue('#yhm'), '');
  await page.evaluate(() => window.pinkieFillSignIn('http://school.test', '20250001', 'demo-pass', true));
  assert.equal(await page.inputValue('#yhm'), '20250001');
  assert.equal(await page.inputValue('#mm'), 'demo-pass');
  await page.waitForFunction(() => window.__submitted === true, null, {timeout: 2000});
});

test('portal-session pinkieFillSignIn signals form immediately when captcha or SMS tab blocks auto-submit', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const actions = [];
  await page.exposeFunction('hear', raw => actions.push(JSON.parse(raw).action));
  await page.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  await page.addInitScript(read('portal-session.js'));
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/captcha') {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!DOCTYPE html><form onsubmit="window.__submitted = true; return false">
          <input type="text" id="yhm" placeholder="学号">
          <input type="password" id="mm" placeholder="密码">
          <input type="text" id="yzm" placeholder="验证码">
          <button type="submit">登 录</button></form>`,
      });
    }
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><form><input type="tel" placeholder="手机号"><input type="text" autocomplete="one-time-code" placeholder="短信验证码"><button>登 录</button></form>`,
    });
  });

  // Captcha form: fills account + password, does NOT submit, and emits 'form' so background watch falls back to SSO / prompts instead of hanging.
  await page.goto('http://school.test/captcha');
  await page.waitForTimeout(100);
  actions.length = 0;
  await page.evaluate(() => window.pinkieFillSignIn('http://school.test', '20250001', 'demo-pass', true));
  await page.waitForTimeout(400);
  assert.equal(await page.inputValue('#yhm'), '20250001');
  assert.equal(await page.inputValue('#mm'), 'demo-pass');
  assert.equal(await page.evaluate(() => Boolean(window.__submitted)), false);
  assert.deepEqual(actions, ['form']);

  // Second call with go=false must NOT emit 'form' again (no loop).
  actions.length = 0;
  await page.evaluate(() => window.pinkieFillSignIn('http://school.test', '20250001', 'demo-pass', false));
  await page.waitForTimeout(100);
  assert.deepEqual(actions, []);

  // SMS-only tab with saved password on same origin: immediately emits 'form' when go=true.
  await page.goto('http://school.test/sms');
  await page.waitForTimeout(100);
  actions.length = 0;
  await page.evaluate(() => window.pinkieFillSignIn('http://school.test', '20250001', 'demo-pass', true));
  await page.waitForTimeout(100);
  assert.deepEqual(actions, ['form']);
});

test('Zhengfang xskbcx inside an iframe uses fixed zero-quota JSON extractor without calling model, and falls back to model if JSON is empty', async t => {
  // 1. Iframe-hosted Zhengfang xskbcx -> 0 model calls.
  const page = await browser.newPage({viewport: {width: 408, height: 640}});
  t.after(() => page.close());
  const said = [];
  await page.exposeFunction('hear', raw => {
    const {action, id, data} = JSON.parse(raw);
    said.push({action, ...data});
    if (id) page.evaluate(([i, v]) => window.pinkieTimetableAnswer(i, true, v), [id, true]).catch(() => {});
  });
  await page.addInitScript('if (window.top === window) window.pinkieTimetable = {postMessage: m => window.hear(m)};');
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/portal') {
      return route.fulfill({contentType: 'text/html; charset=utf-8', body: '<!DOCTYPE html><iframe src="/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151" style="width:100%;height:600px"></iframe>'});
    }
    if (u.pathname === '/kbcx/xskbcx_cxXskbcxIndex.html') {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!DOCTYPE html><select name="xnm"><option value="2026" selected>2026-2027</option></select><select name="xqm"><option value="3" selected>1</option></select>',
      });
    }
    if (u.pathname === '/kbcx/xskbcx_cxXsgrkb.html') {
      return route.fulfill({
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({kbList: [{kcmc: '操作系统', xm: '李老师', cdmc: '教二-305', xqj: '2', jcs: '3-4', zcd: '1-16周'}]}),
      });
    }
    return route.fulfill({contentType: 'application/json; charset=utf-8', body: '[]'});
  });
  page.on('load', () => page.evaluate(script).catch(() => {}));
  await page.goto('http://school.test/portal');
  const end = Date.now() + 8_000;
  while (Date.now() < end && !said.some(one => one.action === 'done')) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(!said.some(one => one.action === 'read'), 'fixed Zhengfang extractor must use 0 model calls: ' + JSON.stringify(said));
  const courses = JSON.parse(said.find(one => one.action === 'courses')?.json || 'null');
  assert.equal(courses?.[0]?.name, '操作系统');
  assert.equal(courses?.[0]?.position, '教二-305');
});
