import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, rename, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import {
  installMockGateway,
  startControlUiE2eServer,
} from "../../ui/src/test-helpers/control-ui-e2e.ts";

// Serve the installed, patched product bundle, not Vite sources.
async function startPinkieServer(root) {
  if (!root) throw new Error("PINKIE_CONTROL_UI is required in pinkie mode");
  const mime = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      let file = path.resolve(root, rel || "index.html");
      if (!file.startsWith(path.resolve(root) + path.sep)) throw new Error("Invalid path");
      try {
        if (!(await stat(file)).isFile()) throw new Error("not a file");
      } catch {
        if (path.extname(file)) {
          res.writeHead(404).end();
          return;
        }
        file = path.join(root, "index.html");
      }
      res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
      let body = await readFile(file);
      if (AUDIT && path.basename(file) === "index.html") body = await addAuditTags(String(body));
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// ---- Layout audit (PINKIE_LAYOUT_AUDIT=1, driven by metre-audit-*.mjs) --------
// Prints one `AUDIT {json}` line per layout defect it can measure in the real page:
// controls covered by another layer, controls on top of each other, cut-off or
// off-screen text and controls, text drawn over text, and horizontal page scroll.
const AUDIT = process.env.PINKIE_LAYOUT_AUDIT === "1";

// Most Metre scenarios block a retired injection and fail unless the page asked
// for it. Put those tags back so the scenario still reaches its Metre surface.
async function addAuditTags(html) {
  const source = await readFile(process.argv[1], "utf8").catch(() => "");
  const names = new Set();
  for (const match of source.replaceAll("\\.", ".").matchAll(/laolao-metre-[a-z-]*[a-z](\.\(js\|css\)|\.js|\.css)/g)) {
    const [file, suffix] = match;
    const stem = file.slice(0, -suffix.length);
    if (suffix.startsWith(".(")) names.add(`${stem}.js`).add(`${stem}.css`);
    else names.add(file);
  }
  const tags = [...names]
    .filter((name) => !html.includes(`/${name}`))
    .map((name) =>
      name.endsWith(".css")
        ? `<link rel="stylesheet" href="/${name}">`
        : `<script src="/${name}"></script>`,
    )
    .join("");
  return tags ? html.replace("</head>", `${tags}</head>`) : html;
}

function collectLayoutIssues() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const INTERACTIVE =
    'button,a[href],input:not([type="hidden"]),textarea,select,summary,[role="button"],[role="menuitem"],' +
    '[role="menuitemradio"],[role="menuitemcheckbox"],[role="option"],[role="tab"],[role="switch"],' +
    '[role="checkbox"],[role="radio"],[role="slider"],[tabindex]:not([tabindex="-1"])';
  const styles = new Map();
  const cs = (el) => {
    let style = styles.get(el);
    if (!style) styles.set(el, (style = getComputedStyle(el)));
    return style;
  };
  const up = (el) => el.parentElement || el.getRootNode()?.host || null;
  const holds = (a, b) => {
    for (let x = b; x; x = up(x)) if (x === a) return true;
    return false;
  };
  const all = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      all.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document.body);
  const describe = (el) => {
    if (!el) return "(nothing)";
    const cls = [...el.classList].slice(0, 2).join(".");
    const label = (
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      (el.childElementCount < 4 ? el.textContent : "") ||
      ""
    )
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 18);
    let host = "";
    for (let x = up(el), i = 0; x && i < 8; x = up(x), i += 1) {
      const name = x.id || [...x.classList].find((c) => /^(pk-|metre|chat-|agent-chat|sidebar|shell)/.test(c));
      if (name) {
        host = ` <${name}>`;
        break;
      }
    }
    return `${el.localName}${el.id ? `#${el.id}` : ""}${cls ? `.${cls}` : ""}${label ? `[${label}]` : ""}${host}`;
  };
  const shown = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true })) return false;
    const style = cs(el);
    if (style.visibility !== "visible" || style.display === "none") return false;
    let opacity = 1;
    for (let x = el; x; x = up(x)) {
      const s = cs(x);
      if (s.display === "none") return false;
      opacity *= Number(s.opacity);
      if (opacity < 0.1) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  };
  // Intersection of the viewport and every clipping ancestor; `scroll` marks axes
  // the user can still reach by scrolling, which are not defects.
  const clipOf = (el) => {
    let box = { l: 0, t: 0, r: vw, b: vh };
    let scrollX = false;
    let scrollY = false;
    let clipper = null;
    for (let x = el, first = true; x; x = up(x), first = false) {
      const s = cs(x);
      if (!first && x !== document.body && x !== document.documentElement) {
        const ox = s.overflowX !== "visible";
        const oy = s.overflowY !== "visible";
        if (ox || oy) {
          const r = x.getBoundingClientRect();
          if (ox) {
            if (/auto|scroll/.test(s.overflowX) && x.scrollWidth > x.clientWidth + 1) scrollX = true;
            if (r.left > box.l || r.right < box.r) clipper ||= x;
            box.l = Math.max(box.l, r.left);
            box.r = Math.min(box.r, r.right);
          }
          if (oy) {
            if (/auto|scroll/.test(s.overflowY) && x.scrollHeight > x.clientHeight + 1) scrollY = true;
            box.t = Math.max(box.t, r.top);
            box.b = Math.min(box.b, r.bottom);
          }
        }
      }
      if (s.position === "fixed") break;
    }
    return { ...box, scrollX, scrollY, clipper };
  };
  const hit = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const box = (r) => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  const issues = [];
  const add = (k, a, b, r) => issues.push({ k, a, b, r: r ? box(r) : undefined });

  if (document.documentElement.scrollWidth > vw + 1)
    add("page-hscroll", `scrollWidth ${document.documentElement.scrollWidth} > ${vw}`);

  const controls = all.filter((el) => el.matches(INTERACTIVE) && shown(el) && cs(el).pointerEvents !== "none");
  const reachable = [];
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const c = clipOf(el);
    const l = Math.max(r.left, c.l);
    const rr = Math.min(r.right, c.r);
    const t = Math.max(r.top, c.t);
    const b = Math.min(r.bottom, c.b);
    const cutX = r.width - Math.max(0, rr - l);
    const cutY = r.height - Math.max(0, b - t);
    if (cutX > 3 && !c.scrollX && r.right > 0 && r.left < vw) add("control-cut-x", describe(el), describe(c.clipper), r);
    if (cutY > 3 && !c.scrollY && b > t) add("control-cut-y", describe(el), undefined, r);
    if ((r.left >= vw || r.right <= 0) && !c.scrollX && cs(el).position !== "absolute")
      add("control-offscreen", describe(el), undefined, r);
    if (rr - l < 4 || b - t < 4) continue;
    const points = [
      [0.5, 0.5],
      [0.2, 0.25],
      [0.8, 0.25],
      [0.2, 0.75],
      [0.8, 0.75],
    ].map(([px, py]) => [l + (rr - l) * px, t + (b - t) * py]);
    let blocked = 0;
    let by = null;
    for (const [x, y] of points) {
      const top = hit(x, y);
      if (!top || holds(el, top)) continue;
      const label = top.closest?.("label");
      if (label && (label.control === el || holds(label, el))) continue;
      blocked += 1;
      by = top;
    }
    if (blocked >= 2) {
      let layer = by;
      while (layer && up(layer) && !holds(up(layer), el)) layer = up(layer);
      add(blocked === 5 ? "covered" : "partly-covered", describe(el), `${describe(by)} in ${describe(layer)} z=${cs(layer || by).zIndex}`, r);
    }
    if (blocked < 5) reachable.push({ el, r: new DOMRect(l, t, rr - l, b - t) });
  }
  for (let i = 0; i < reachable.length; i += 1) {
    for (let j = i + 1; j < reachable.length; j += 1) {
      const a = reachable[i];
      const b = reachable[j];
      if (holds(a.el, b.el) || holds(b.el, a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 3 && h > 3) add("controls-overlap", describe(a.el), `${describe(b.el)} ${box(b.r)} ${Math.round(w)}x${Math.round(h)}`, a.r);
    }
  }

  const texts = [];
  for (const el of all) {
    if (el.localName === "script" || el.localName === "style" || el.localName === "option") continue;
    const nodes = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!nodes.length || !shown(el)) continue;
    const c = clipOf(el);
    const own = el.getBoundingClientRect();
    if (own.width <= 2 || own.height <= 2 || cs(el).clip !== "auto" || cs(el).clipPath !== "none") continue;
    let ellipsis = false;
    let clamp = false;
    for (let x = el, i = 0; x && i < 4; x = up(x), i += 1) {
      if (cs(x).textOverflow === "ellipsis") ellipsis = true;
      if (cs(x).webkitLineClamp !== "none") clamp = true;
      if (/(hidden|clip)/.test(cs(x).overflowX + cs(x).overflowY)) break;
    }
    for (const node of nodes) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width < 3 || r.height < 6) continue;
        const l = Math.max(r.left, c.l);
        const rr = Math.min(r.right, c.r);
        const t = Math.max(r.top, c.t);
        const b = Math.min(r.bottom, c.b);
        const inside = rr - l > 2 && b - t > 2;
        if (inside && !c.scrollX && !ellipsis && !clamp && r.width - (rr - l) > 4)
          add("text-cut-x", describe(el), describe(c.clipper), r);
        if (inside && !c.scrollY && !clamp && r.height - (b - t) > 4) add("text-cut-y", describe(el), undefined, r);
        if (inside) texts.push({ el, l, t, r: rr, b });
      }
    }
    if (!ellipsis && !clamp && /(hidden|clip)/.test(cs(el).overflowX) && el.scrollWidth > el.clientWidth + 3)
      add("text-cut-x", describe(el), "itself", own);
  }
  const opaqueBetween = (top, other) => {
    for (let x = top; x && !holds(x, other); x = up(x)) {
      const m = cs(x).backgroundColor.match(/[\d.]+/g);
      if (m && (m.length < 4 || Number(m[3]) > 0.9)) return true;
    }
    return false;
  };
  for (let i = 0; i < texts.length; i += 1) {
    for (let j = i + 1; j < texts.length; j += 1) {
      const a = texts[i];
      const b = texts[j];
      if (a.el === b.el || holds(a.el, b.el) || holds(b.el, a.el)) continue;
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l);
      const h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (w < 4 || h < 5) continue;
      const area = Math.min((a.r - a.l) * (a.b - a.t), (b.r - b.l) * (b.b - b.t));
      if (w * h < area * 0.2) continue;
      const top = hit(Math.max(a.l, b.l) + w / 2, Math.max(a.t, b.t) + h / 2);
      if (!top) continue;
      const aTop = holds(a.el, top) || holds(top, a.el);
      const bTop = holds(b.el, top) || holds(top, b.el);
      if (aTop === bTop) continue;
      if (opaqueBetween(aTop ? a.el : b.el, aTop ? b.el : a.el)) continue;
      add("text-overlap", describe(a.el), describe(b.el), new DOMRect(a.l, a.t, a.r - a.l, a.b - a.t));
    }
  }
  for (const el of all) {
    const style = cs(el);
    const floating = style.position === "fixed" || style.position === "absolute";
    const role = el.getAttribute("role");
    if (!floating || !(role === "dialog" || role === "menu" || role === "listbox" || Number(style.zIndex) > 0)) continue;
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 60 || r.height < 30 || r.right <= 0 || r.left >= vw) continue;
    const c = clipOf(el);
    if (r.right - c.r > 3 && !c.scrollX) add("layer-spills-right", describe(el), describe(c.clipper), r);
    if (c.l - r.left > 3 && !c.scrollX) add("layer-spills-left", describe(el), describe(c.clipper), r);
    if (r.bottom - c.b > 3 && !c.scrollY) add("layer-spills-bottom", describe(el), `clip bottom ${Math.round(c.b)} ${describe(up(el))}`, r);
    if (c.t - r.top > 3 && !c.scrollY) add("layer-spills-top", describe(el), undefined, r);
  }
  return issues;
}

// Floating layers (menus, popovers, cards, drawers) with their own defects.
function probeLayers() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  window.__auditLayerSeq ||= 0;
  const up = (el) => el.parentElement || el.getRootNode()?.host || null;
  const holds = (a, b) => {
    for (let x = b; x; x = up(x)) if (x === a) return true;
    return false;
  };
  const describe = (el) => {
    if (!el) return "(nothing)";
    const cls = [...el.classList].slice(0, 2).join(".");
    const label = (el.getAttribute("aria-label") || "").trim().slice(0, 14);
    return `${el.localName}${el.id ? `#${el.id}` : ""}${cls ? `.${cls}` : ""}${label ? `[${label}]` : ""}`;
  };
  const layers = [];
  for (const el of document.querySelectorAll("body *")) {
    const style = getComputedStyle(el);
    const floating = style.position === "fixed" || style.position === "absolute";
    const role = el.getAttribute("role");
    if (!floating && !(role === "dialog" || role === "menu" || role === "listbox")) continue;
    if (floating && style.zIndex === "auto" && !role) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 80 || r.height < 36 || r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) continue;
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) continue;
    let opacity = 1;
    for (let x = el; x; x = up(x)) opacity *= Number(getComputedStyle(x).opacity);
    if (opacity < 0.1 || style.pointerEvents === "none") continue;
    if (layers.some((other) => holds(other.el, el))) continue;
    el.dataset.auditLayer ||= String(++window.__auditLayerSeq);
    layers.push({ el, r, style });
  }
  const input = document.querySelector(".agent-chat__composer-combobox textarea");
  const box = input?.getBoundingClientRect();
  return layers.map(({ el, r, style }) => {
    const faults = [];
    if (r.right > vw + 3 || r.left < -3 || r.bottom > vh + 3 || r.top < -3)
      faults.push(["layer-outside-window", `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} in ${vw}x${vh}`]);
    for (let x = el; x && style.position !== "fixed"; x = up(x)) {
      const parent = up(x);
      if (!parent || parent === document.body) break;
      const s = getComputedStyle(parent);
      if (s.overflowX !== "visible" || s.overflowY !== "visible") {
        const c = parent.getBoundingClientRect();
        if ((s.overflowX !== "auto" && s.overflowX !== "scroll" && (r.left < c.left - 3 || r.right > c.right + 3)) ||
            (s.overflowY !== "auto" && s.overflowY !== "scroll" && (r.top < c.top - 3 || r.bottom > c.bottom + 3))) {
          faults.push(["layer-clipped-by", describe(parent)]);
          break;
        }
      }
      if (getComputedStyle(x).position === "fixed") break;
    }
    const covering = new Map();
    for (const px of [0.06, 0.5, 0.94]) {
      for (const py of [0.08, 0.5, 0.92]) {
        const x = r.left + r.width * px;
        const y = r.top + r.height * py;
        if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
        const top = document.elementFromPoint(x, y);
        if (!top || holds(el, top) || holds(top, el)) continue;
        let host = top;
        while (up(host) && !holds(up(host), el)) host = up(host);
        covering.set(describe(host), (covering.get(describe(host)) || 0) + 1);
      }
    }
    for (const [who, points] of covering) faults.push(["layer-covered-by", `${who} (${points}/9)`]);
    if (box && !holds(el, input) && !holds(input, el)) {
      const w = Math.min(r.right, box.right) - Math.max(r.left, box.left);
      const h = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
      if (w > 12 && h > 12 && !/backdrop|mask|splash|transition/.test(el.className))
        faults.push(["layer-over-input", `${Math.round(w)}x${Math.round(h)}`]);
    }
    return { id: el.dataset.auditLayer, name: describe(el), z: style.zIndex, faults };
  });
}

function tagTriggers(composerOnly) {
  const COMPOSER = ".agent-chat__composer-shell, .agent-chat__input, .agent-chat__composer-controls, .agent-chat__composer-meta, .pk-eng-controls__left, .pk-eng-controls__right";
  const all = [...document.querySelectorAll(
    '[aria-haspopup]:not([aria-haspopup="false"]), summary, button[aria-expanded="false"], .pk-eng-chip, .chat-controls__inline-select-trigger, ' +
      ".agent-chat__input button, .agent-chat__composer-controls button, .agent-chat__composer-meta button",
  )];
  const rank = (el) => (el.closest(COMPOSER) ? 0 : 1);
  all.sort((a, b) => rank(a) - rank(b));
  const names = new Set();
  const found = [];
  document.querySelectorAll("[data-audit-trigger]").forEach((el) => el.removeAttribute("data-audit-trigger"));
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || el.disabled) continue;
    if (el.matches(".chat-send-btn, .chat-send-btn--stop, [type=submit]")) continue;
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) continue;
    if (composerOnly && rank(el) !== 0) continue;
    const label = `${el.localName}.${[...el.classList].slice(0, 2).join(".")}[${(el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 14)}]`;
    if (names.has(label)) continue;
    names.add(label);
    el.setAttribute("data-audit-trigger", String(found.length));
    found.push({ label, composer: rank(el) === 0 });
    if (found.length >= 28) break;
  }
  return found;
}

async function exploreLayers(page, { emit, composerOnly, pairs }) {
  const triggers = await page.evaluate(tagTriggers, composerOnly);
  const click = async (i) => {
    try {
      await page.locator(`[data-audit-trigger="${i}"]`).click({ timeout: 1200 });
      return null;
    } catch (error) {
      const why = String(error.message).match(/<[^>]*>[^\n]{0,60}intercepts pointer events/);
      return why ? why[0] : "not clickable";
    }
  };
  const layersNow = () => page.evaluate(probeLayers).catch(() => []);
  const close = async (baseIds) => {
    const left = async () => (await layersNow()).filter((l) => !baseIds.has(l.id));
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(180);
    const afterEsc = await left();
    if (!afterEsc.length) return { afterEsc, afterOutside: [] };
    const vp = page.viewportSize();
    await page.mouse.click(Math.round(vp.width * 0.55), 90).catch(() => {});
    await page.waitForTimeout(180);
    return { afterEsc, afterOutside: await left() };
  };
  const opens = [];
  for (let i = 0; i < triggers.length; i += 1) {
    const base = await layersNow();
    const baseIds = new Set(base.map((l) => l.id));
    const blocked = await click(i);
    if (blocked) {
      if (blocked !== "not clickable") emit("trigger-blocked", triggers[i].label, blocked);
      continue;
    }
    await page.waitForTimeout(380);
    const fresh = (await layersNow()).filter((l) => !baseIds.has(l.id));
    for (const layer of fresh) for (const [kind, detail] of layer.faults) emit(kind, `${triggers[i].label} -> ${layer.name}`, detail);
    await emit.layout(`open:${triggers[i].label}`);
    if (triggers[i].label.includes("topbar-nav-toggle")) await emit.geom?.().catch(() => {});
    const { afterEsc, afterOutside } = await close(baseIds);
    for (const layer of afterEsc) emit("stays-open-after-esc", `${triggers[i].label} -> ${layer.name}`, "");
    for (const layer of afterOutside) emit("stays-open-after-outside-click", `${triggers[i].label} -> ${layer.name}`, "");
    if (afterOutside.length) {
      await click(i);
      await page.waitForTimeout(150);
    }
    if (fresh.length && triggers[i].composer) opens.push(i);
  }
  if (!pairs) return;
  // Open one composer layer, then click another composer button: the first must go away.
  for (const first of opens) {
    for (const second of opens) {
      if (first === second) continue;
      const baseIds = new Set((await layersNow()).map((l) => l.id));
      if (await click(first)) continue;
      await page.waitForTimeout(300);
      const firstIds = (await layersNow()).filter((l) => !baseIds.has(l.id));
      const blocked = await click(second);
      if (blocked) {
        if (blocked !== "not clickable") emit("second-trigger-blocked", `${triggers[first].label} then ${triggers[second].label}`, blocked);
      } else {
        await page.waitForTimeout(320);
        const now = await layersNow();
        const stay = firstIds.filter((l) => now.some((n) => n.id === l.id));
        const added = now.filter((l) => !baseIds.has(l.id) && !firstIds.some((f) => f.id === l.id));
        if (stay.length && added.length)
          emit("two-layers-open", `${triggers[first].label} then ${triggers[second].label}`, `${stay[0].name} + ${added[0].name}`);
      }
      await close(baseIds);
    }
  }
}

function dumpGeometry() {
  const out = {};
  for (const [key, selector] of Object.entries({
    input: ".agent-chat__input",
    box: ".agent-chat__composer-combobox",
    area: ".agent-chat__composer-combobox textarea",
    stash: ".pk-stash",
    send: ".agent-chat__input button.chat-send-btn",
    tray: ".agent-chat__input .pinkie-tray-btn",
    model: ".agent-chat__input .chat-composer-model-control",
    effort: ".agent-chat__input .pinkie-effort-trigger",
    tier: ".agent-chat__input .pinkie-effort-trigger .pinkie-external-tier",
    perm: ".pk-perm-chip",
    back: ".pk-metre-backstage",
    mode: "aside.sidebar .laolao-mode-switcher",
    sidebar: "aside.sidebar",
    env: ".pk-env-toggle",
    main: ".chat-main",
    board: "#pk-metre-board",
    wsHeader: ".pk-workspace-header",
    rail: ".chat-workspace-rail",
    topbar: "openclaw-app-topbar",
  })) {
    const el = document.querySelector(selector);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const s = getComputedStyle(el);
    out[key] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
    if (key === "box" || key === "area" || key === "input")
      out[`${key}Css`] = `p=${s.padding} m=${s.margin} pos=${s.position} z=${s.zIndex}`;
  }
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  };
  out.topKeys = [...document.querySelectorAll("openclaw-app-topbar button, .chat-workspace-rail button")]
    .filter((el) => el.getBoundingClientRect().width > 0 && el.checkVisibility({ visibilityProperty: true }))
    .map((el) => `${el.classList[0] || el.localName}@${rect(el).join(",")}`);
  // Why the settings page paints over the drawer: the stacking contexts on both sides.
  for (const [key, selector] of [["stackDrawer", ".shell-nav"], ["stackSettings", "#laolao-user-settings"]]) {
    const start = document.querySelector(selector);
    if (!start?.getBoundingClientRect().width) continue;
    const chain = [];
    for (let el = start; el && el !== document.documentElement; el = el.parentElement) {
      const s = getComputedStyle(el);
      const why = [
        s.position !== "static" && s.zIndex !== "auto" ? `z${s.zIndex}` : "",
        s.position === "fixed" || s.position === "sticky" ? s.position : "",
        Number(s.opacity) < 1 ? "opacity" : "",
        s.transform !== "none" ? "transform" : "",
        s.filter !== "none" ? "filter" : "",
        s.isolation === "isolate" ? "isolate" : "",
        /paint|layout|strict|content/.test(s.contain) ? `contain:${s.contain}` : "",
        s.willChange !== "auto" ? `will:${s.willChange}` : "",
        s.animationName !== "none" ? `anim:${s.animationName}/${s.animationFillMode}` : "",
      ].filter(Boolean);
      if (why.length) chain.push(`${el.localName}.${el.classList[0] || el.id}(${why.join(" ")})`);
    }
    out[key] = chain;
  }
  return out;
}

async function runAudit(page, { name, width, theme, broken = false }) {
  const seen = new Set();
  const report = async (state, size) => {
    const issues = await page.evaluate(collectLayoutIssues);
    for (const issue of issues) {
      const id = `${issue.k}|${issue.a}|${issue.b ?? ""}`;
      // Extra states and sizes only report what the first pass did not show.
      const key = `${state.startsWith("size") ? state : ""}|${id}`;
      if (seen.has(key) || (state !== "base" && seen.has(`|${id}`))) continue;
      seen.add(key);
      console.log(`AUDIT ${JSON.stringify({ s: name, size, theme, state, broken, ...issue })}`);
    }
  };
  const size = () => `${page.viewportSize().width}x${page.viewportSize().height}`;
  await report("base", size());
  const geom = async () => {
    if (process.env.PINKIE_AUDIT_GEOM !== "1") return;
    console.log(`AUDIT-GEOM ${name} ${size()} ${JSON.stringify(await page.evaluate(dumpGeometry))}`);
  };
  await geom();
  if (theme !== "light" || broken) return;
  const logged = new Set();
  const emit = (kind, a, b) => {
    const id = `${kind}|${a}|${b}|${size()}`;
    if (logged.has(id)) return;
    logged.add(id);
    console.log(`AUDIT ${JSON.stringify({ s: name, size: size(), theme, state: "layers", broken, k: kind, a, b })}`);
  };
  emit.layout = (state) => report(state, size()).catch(() => {});
  emit.geom = geom;
  const pairs = process.env.PINKIE_AUDIT_PAIRS === "1";
  await exploreLayers(page, { emit, composerOnly: false, pairs: pairs && width === 1440 });
  if (width !== 1440) return;
  for (const next of [
    [1100, 900],
    [900, 700],
    [760, 500],
    [1440, 520],
  ]) {
    await page.setViewportSize({ width: next[0], height: next[1] });
    await page.waitForTimeout(450);
    await report(`size:${next.join("x")}`, size()).catch(() => {});
    await geom().catch(() => {});
    if (next[0] === 900 || next[0] === 760) await exploreLayers(page, { emit, composerOnly: true, pairs: false });
  }
}

// The native study-desk host stays inert while the HTML still carries a
// <script src*="/laolao-study-desk.js"> tag, so strip those tags from documents.
export async function stripLegacyStudyDeskScripts(page) {
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.resourceType() !== "document") {
      return route.fallback();
    }
    const response = await route.fetch();
    const body = await response.text();
    const stripped = body.replace(
      /<script\b[^>]*\bsrc=["'][^"']*laolao-study-desk[^"']*["'][^>]*>\s*<\/script>/gi,
      "",
    );
    await route.fulfill({ response, body: stripped });
  });
}

// setup runs independently for each viewport/theme, after the mock is installed.
// prepare (optional) runs before navigation, e.g. to stub one legacy injection.
export async function captureShots({
  name,
  route,
  scenario = {},
  prepare,
  setup,
  // Pinkie-mode readiness: the default sidebar list is hidden in learning mode,
  // so learning-mode scripts pass their own visible landmark.
  ready = "#laolao-session-manager",
  widths = [1440, 820],
  themes = ["light", "dark"],
}) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name) || !/^\/?[a-zA-Z0-9/_-]*$/.test(route)) {
    throw new Error("Invalid screenshot name or route");
  }
  const outIndex = process.argv.indexOf("--out");
  if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error("Missing --out directory");
  const output = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
  await mkdir(output, { recursive: true });
  if (AUDIT) {
    widths = [1440, 820];
    themes = ["light", "dark"];
  }
  const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
  const server = pinkie
    ? await startPinkieServer(process.env.PINKIE_CONTROL_UI)
    : await startControlUiE2eServer();
  let browser;
  const pages = new Map();
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of widths)
      for (const theme of themes) {
        if (AUDIT && width !== 1440 && theme === "dark") continue;
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme: theme,
          serviceWorkers: "block",
          locale: "zh-CN",
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          pages.set(context, page);
          const gateway = await installMockGateway(page, scenario);
          await prepare?.({ page, gateway, width, theme, pinkie });
          if (pinkie)
            await page.addInitScript(
              ({ theme, sessionKey, activeMode }) => {
                localStorage.setItem("openclaw.i18n.locale", "zh-CN");
                localStorage.setItem("laolao:active-mode", activeMode);
                localStorage.setItem("laolao.workspaceMode.v1", activeMode);
                localStorage.setItem("laolao:motion-preference", "reduce");
                sessionStorage.setItem("laolao:startup-home-seen", "1");
                const gatewayUrl = location.origin.replace(/^http/, "ws");
                const settings = JSON.stringify({
                  gatewayUrl,
                  token: "mock",
                  sessionKey,
                  lastActiveSessionKey: sessionKey,
                  themeMode: theme,
                  navCollapsed: false,
                });
                localStorage.setItem("openclaw.control.settings.v1", settings);
                localStorage.setItem(`openclaw.control.settings.v1:${gatewayUrl}`, settings);
              },
              {
                theme,
                sessionKey: scenario.sessionKey || "main",
                activeMode: scenario.activeMode || "project",
              },
            );
          await page.goto(new URL(route.replace(/^\//, ""), server.baseUrl).href);
          try {
            await setup?.({ page, gateway, width, theme });
            await page.locator(`html[data-theme-mode="${theme}"]`).waitFor();
            if (pinkie) {
              await page.locator(ready).waitFor({ timeout: 30000 });
              await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30000 });
            }
          } catch (error) {
            await page.screenshot({
              path: path.join(output, `debug-${name}-${width}-${theme}.png`),
            });
            throw error;
          }
          await page.screenshot({
            path: path.join(output, `${name}${pinkie ? "-pinkie" : ""}-${width}-${theme}.png`),
            animations: "disabled",
          });
          if (AUDIT) await runAudit(page, { name, width, theme });
        } catch (error) {
          if (!AUDIT) throw error;
          console.log(
            `AUDIT-ERR ${JSON.stringify({ name, width, theme, error: String(error?.message || error).split("\n")[0].slice(0, 240) })}`,
          );
          const cell = pages.get(context);
          if (cell) await runAudit(cell, { name, width, theme, broken: true }).catch(() => {});
        } finally {
          await context.close();
        }
      }
  } finally {
    await browser?.close();
    await server.close();
  }
}

// Metre is entered through its session (scenario.sessionKey "agent:metre:main"), the way the
// product does it. In pinkie mode the legacy mode switcher re-derives data-laolao-mode from the
// session / stored mode on every repaint, so hand-setting the attribute is reverted and the page
// ends up half Metre, half the stored project mode (Pinkie avatar + 项目模式 in the sidebar).
// Bare mode has no switcher, so the attribute is set by hand there.
export async function enterMetreMode(page) {
  const isMetre = () => document.documentElement.getAttribute("data-laolao-mode") === "metre";
  try {
    await page.waitForFunction(isMetre, null, { timeout: 15_000 });
  } catch (error) {
    if (await page.locator(".laolao-mode-switcher").count()) {
      throw new Error(
        "the mode switcher did not enter Metre (scenario.sessionKey must be agent:metre:*)",
        { cause: error },
      );
    }
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
  }
}

// Fails when a Pinkie mode label is still on screen once Metre is up.
export async function assertNoPinkieModeLabel(page) {
  await page.waitForTimeout(500);
  const isMetre = await page.evaluate(
    () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
  );
  if (!isMetre) {
    throw new Error("data-laolao-mode left Metre before the screenshot");
  }
  for (const label of ["唠嗑模式", "项目模式", "想法模式", "学习模式", "无限制模式"]) {
    const found = page.getByText(label, { exact: true });
    for (let i = 0; i < (await found.count()); i += 1) {
      if (await found.nth(i).isVisible()) {
        throw new Error(`Pinkie mode label "${label}" is visible in Metre mode`);
      }
    }
  }
}

// Run every Metre scenario in one job with the layout audit on. Each shard is its
// own `metre-audit-N.mjs` so the workflow gives it its own runner and time limit.
export async function runMetreAudit(shard, shards, only) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const outIndex = process.argv.indexOf("--out");
  const output = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
  await mkdir(output, { recursive: true });
  const scripts = [];
  for (const file of (await readdir(here)).toSorted()) {
    if (!/metre.*\.mjs$/.test(file) || /^metre-audit-|\.test\.mjs$/.test(file)) continue;
    if ((await readFile(path.join(here, file), "utf8")).includes("captureShots(")) scripts.push(file);
  }
  const mine = (list) =>
    only ? list.filter((file) => only.test(file)) : list.filter((_, index) => index % shards === shard);
  const queue = mine(scripts);
  const found = new Map();
  const errors = [];
  const run = (file) =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ["--import", "tsx", path.join(here, file), "--out", path.join(output, "cells", file)],
        {
          env: {
            ...process.env,
            PINKIE_LAYOUT_AUDIT: "1",
            PINKIE_AUDIT_PAIRS: /k6-metre-(chat|engine-menu|keys|suggest)\.mjs$/.test(file) ? "1" : "",
            PINKIE_AUDIT_GEOM: only ? "1" : "",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let out = "";
      let err = "";
      child.stdout.on("data", (data) => (out += data));
      child.stderr.on("data", (data) => (err += data));
      const timer = setTimeout(() => child.kill("SIGKILL"), 14 * 60_000);
      child.on("close", (code) => {
        clearTimeout(timer);
        for (const line of out.split("\n")) {
          if (line.startsWith("AUDIT-ERR ")) errors.push(line);
          else if (line.startsWith("AUDIT-GEOM ")) console.log(line);
          else if (line.startsWith("AUDIT ")) {
            const issue = JSON.parse(line.slice(6));
            const key = JSON.stringify([issue.s, issue.k, issue.a, issue.b ?? "", issue.state.replace(/^size:.*/, "base")]);
            const entry = found.get(key) || { ...issue, where: new Set() };
            entry.where.add(`${issue.size}${issue.theme === "dark" ? "d" : ""}${issue.broken ? "!" : ""}`);
            found.set(key, entry);
          }
        }
        if (code !== 0)
          errors.push(`AUDIT-ERR ${JSON.stringify({ name: file, exit: code, error: err.trim().split("\n").slice(-3).join(" | ").slice(0, 300) })}`);
        console.log(`AUDIT-DONE ${file} exit=${code}`);
        resolve();
      });
    });
  const workers = Array.from({ length: 3 }, async () => {
    while (queue.length) await run(queue.shift());
  });
  await Promise.all(workers);
  console.log("===== AUDIT SUMMARY =====");
  for (const entry of [...found.values()].toSorted((a, b) => `${a.s}|${a.k}|${a.a}`.localeCompare(`${b.s}|${b.k}|${b.a}`))) {
    const where = [...entry.where].join(",");
    console.log(
      `SUM ${entry.s.replace(/^k6-metre-/, "")} ${entry.state.startsWith("open:") ? `{${entry.state.slice(5)}} ` : ""}${entry.k} :: ${entry.a}${entry.b ? ` <= ${entry.b}` : ""} @${where} ${entry.r ? JSON.stringify(entry.r) : ""}`,
    );
  }
  for (const line of errors) console.log(line);
  console.log(`===== ${found.size} findings, ${errors.length} errors =====`);
  // The upload step needs at least one picture.
  for (const file of mine(scripts)) {
    const dir = path.join(output, "cells", file);
    for (const png of await readdir(dir).catch(() => [])) await rename(path.join(dir, png), path.join(output, png));
  }
}
