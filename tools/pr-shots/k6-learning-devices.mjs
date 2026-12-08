// K6: laolao-learning-devices.js (+ .css, + laolao-learning-devices-engine.js) migrated into
// cle-core. learning-devices-boot.ts wires the existing devices-view.ts / devices-engine.ts
// (#72 / #128) onto Pinkie.learning.devices; styles moved to ui/src/styles/learning-devices.css.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-learning-devices.js         -> 200, empty body
//   laolao-learning-devices.css        -> 200, empty body
//   laolao-learning-devices-engine.js  -> 200, empty body
// so the labs below are drawn by the native renderer and styled only by the new stylesheet.
// The injection mounts nothing by itself (learning cards call it), so the script mounts a
// zener lab, a 74LS161 counter after two CP pulses and a pointer-memory trace in a panel.
// Like the real host (inline-view.ts), host.button adds .pinkie-il-button, so the shot checks
// that learning-devices.css still wins over the host button rules (bit key height, pressed
// colours, image button box) and that Pinkie night (only [data-pinkie-night]) applies.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-learning-devices(?:-engine)?\.(?:js|css)(?:[?#]|$)/;

await captureShots({
  name: "k6-learning-devices",
  route: "chat",
  widths: [1440, 820],
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    await page.reload();
    await page.waitForFunction(
      () => typeof window.Pinkie?.learning?.devices?.render === "function",
      null,
      {
        timeout: 30_000,
      },
    );
    await page
      .locator(".agent-chat__composer-shell")
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
      .catch(() => console.warn("k6-learning-devices: composer not visible, using fallback box"));
    // run 48014387472: the occlusion check ran before captureShots' own splash wait, so the
    // entry splash was still on top. Wait for it here, same as lib.mjs does before capture.
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const report = await page.evaluate(async () => {
      const api = window.Pinkie.learning.devices;
      await api.ready;
      let id = 0;
      const host = {
        button(text, onClick, cls) {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = text;
          b.className = ["pinkie-il-button", cls].filter(Boolean).join(" ");
          b.addEventListener("click", () => void onClick());
          return b;
        },
        preserve: (_el, fn) => fn(),
        uid: () => `shot${++id}`,
        call: async () => ({}),
      };
      // run 47986919500: a full-height fixed panel sat under the top bar pills, the right icon
      // rail and the Pinkie sprite. In the product the lab is a card in the chat column, so the
      // panel takes the composer's column, starts below every fixed/sticky overlay at the top
      // and pulls its edges back from any overlay left inside that box (sprite, rail, search).
      const panel = document.createElement("div");
      panel.id = "k6-learning-devices-shot";
      panel.className = "pinkie-learning-inline";
      const shellEl = document.querySelector(".agent-chat__composer-shell");
      const shell = shellEl?.getBoundingClientRect();
      const box = {
        left: 16,
        right: Math.min(innerWidth - 16, 16 + 760),
        top: 16,
        bottom: innerHeight - 16,
      };
      if (shell && shell.width > 0 && shell.top > 200) {
        Object.assign(box, { left: shell.left, right: shell.right, bottom: shell.top - 12 });
      }
      const crosses = (r) =>
        r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
      const area = innerWidth * innerHeight;
      const shown = (el, r) => {
        const cs = getComputedStyle(el);
        return (
          r.width > 0 &&
          r.height > 0 &&
          cs.display !== "none" &&
          cs.visibility !== "hidden" &&
          Number(cs.opacity) > 0
        );
      };
      const candidates = [...document.body.querySelectorAll("*")].filter(
        (el) => !(shellEl && (shellEl.contains(el) || el.contains(shellEl))),
      );
      // run 48036775219: the panel still started at y≈15 under the header pill left of 累计估算
      // and over the Pinkie sprite. Only fixed/sticky elements were cleared, but .topbar is
      // static in this layout and the sprite is absolute. Same rules as k6-learning-inline
      // (#568 @42487429): clear every visible painted thing in the top band of the column,
      // whatever its position, then trim around positioned decorations inside the box.
      const blockers = [];
      for (const el of candidates) {
        const r = el.getBoundingClientRect();
        const painted =
          /^(IMG|SVG|CANVAS|BUTTON|INPUT|svg)$/.test(el.tagName) ||
          [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (
          painted &&
          r.top < 160 &&
          r.bottom < 240 &&
          r.width * r.height < area * 0.4 &&
          crosses(r) &&
          shown(el, r) &&
          r.bottom + 12 > box.top
        ) {
          box.top = r.bottom + 12;
          blockers.push(el);
        }
      }
      for (const el of candidates) {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const decor =
          el.id === "pk-sprite" ||
          /^(IMG|CANVAS|svg)$/.test(el.tagName) ||
          (cs.backgroundImage !== "none" && !cs.backgroundImage.startsWith("linear-gradient"));
        const overlay = /^(fixed|sticky)$/.test(cs.position) && r.width * r.height < area * 0.4;
        if (
          !/^(fixed|absolute|sticky)$/.test(cs.position) ||
          !(decor || overlay) ||
          (decor && !overlay && r.width * r.height > area * 0.25) ||
          !crosses(r) ||
          !shown(el, r)
        ) {
          continue;
        }
        blockers.push(el);
        // Keep the bigger remainder: trim the edge the overlay is closest to.
        const cut = [
          ["right", (r.left - 12 - box.left) * (box.bottom - box.top)],
          ["bottom", (box.right - box.left) * (r.top - 12 - box.top)],
          ["left", (box.right - r.right - 12) * (box.bottom - box.top)],
        ].toSorted((x, y) => y[1] - x[1])[0][0];
        if (cut === "right") {
          box.right = r.left - 12;
        } else if (cut === "bottom") {
          box.bottom = r.top - 12;
        } else {
          box.left = r.right + 12;
        }
      }
      panel.style.cssText =
        `position:fixed;left:${Math.round(box.left)}px;top:${Math.round(box.top)}px;` +
        `width:${Math.round(box.right - box.left)}px;height:${Math.round(box.bottom - box.top)}px;` +
        "z-index:9999;margin:0;overflow:auto;display:grid;gap:14px;align-content:start;" +
        "padding:14px;box-sizing:border-box;box-shadow:0 8px 32px rgba(0,0,0,.18)";
      document.body.append(panel);
      const views = [];
      const mount = (visual) => {
        const element = document.createElement("section");
        const body = document.createElement("div");
        element.append(body);
        panel.append(element);
        const view = {
          data: { visual },
          body,
          element,
          draw() {},
          disposed: false,
          visible: true,
          expanded: true,
          generation: 1,
          ref: { sessionKey: "agent:learning:main" },
          enqueue() {},
          say() {},
          flush: async () => true,
        };
        views.push(view);
        api.render(view, host);
        return view;
      };
      // run 48036775219: the chart is a fixed 0–36 V square (devices-view.ts, same as the legacy
      // injection), so a 5.1 V plateau read as a flat line. A 12 V zener on 24 V puts the knee
      // mid-chart while staying regulated (IZ 24.4 mA, PZ 0.29 W, PR 0.44 W).
      const zenerFields = { Vin: 24, R: 330, RL: 1000, Vz: 12, Izmin: 1, Pmax: 0.5, PRmax: 0.5 };
      const zenerState = {
        values: { ...zenerFields },
        q: 0,
        seen: [],
        cursor: 0,
        history: [{ values: { ...zenerFields }, q: 0, reason: "初始状态" }],
      };
      mount({
        id: "shot-zener",
        kind: "device_lab",
        title: "稳压管并联稳压实验",
        definition: {
          device: "zener",
          initial: 0,
          values: zenerFields,
          minterms: [],
          exampleFields: [],
        },
        state: zenerState,
      });
      const counterFields = { CLK: 0, CLR_n: 1, LOAD_n: 1, ENP: 1, ENT: 1, DATA: 0 };
      const counter = mount({
        id: "shot-counter",
        kind: "device_lab",
        title: "74LS161 计数器",
        definition: {
          device: "counter161",
          initial: 14,
          values: counterFields,
          minterms: [],
          exampleFields: [],
        },
        state: {
          values: { ...counterFields },
          q: 14,
          seen: [],
          cursor: 0,
          history: [{ values: { ...counterFields }, q: 14, reason: "初始状态" }],
        },
      });
      const pulse = [...counter.body.querySelectorAll("button")].find(
        (b) => b.textContent === "一个 CP 脉冲",
      );
      pulse?.click();
      pulse?.click();
      const memoryBody = document.createElement("div");
      panel.append(memoryBody);
      api.renderMemory(
        memoryBody,
        [
          { id: "a", name: "a", type: "int[3]", values: [10, 20, 30] },
          {
            id: "p",
            name: "p",
            type: "int*",
            values: ["&a[1]"],
            pointer: { target: "a", index: 1 },
          },
        ],
        host,
      );
      const figure = panel.querySelector(".pld-figure");
      const panelBox = panel.getBoundingClientRect();
      const composer = document.querySelector(".agent-chat__composer-shell");
      // Every visible text node in the panel must be the topmost thing at its centre.
      const covered = [];
      for (const el of panel.querySelectorAll("*")) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        if (
          !own ||
          r.width === 0 ||
          x < panelBox.left ||
          x > panelBox.right ||
          y < panelBox.top ||
          y > panelBox.bottom
        ) {
          continue;
        }
        const top = document.elementFromPoint(x, y);
        if (top && !panel.contains(top)) {
          covered.push(
            `${el.textContent.trim().slice(0, 16)} <- ${top.tagName.toLowerCase()}.${String(top.className?.baseVal ?? top.className).split(" ")[0]}`,
          );
        }
      }
      // Host button cascade: measured after the coverage pass so the probes do not count.
      const bit = panel.querySelector('.pinkie-il-button.pld-bit[aria-pressed="true"]');
      const imageButton = host.button("", () => {}, "pld-image-button");
      panel.append(imageButton);
      const activeProbe = document.createElement("span");
      activeProbe.style.background = "var(--pld-active)";
      bit?.closest(".pld-root")?.append(activeProbe);
      const bitStyle = bit ? getComputedStyle(bit) : null;
      const imageStyle = getComputedStyle(imageButton);
      const cascade = {
        bitHostClass: bit?.classList.contains("pinkie-il-button") ?? false,
        bitMinHeight: bitStyle?.minHeight ?? null,
        bitBackground: bitStyle?.backgroundColor ?? null,
        activeBackground: getComputedStyle(activeProbe).backgroundColor,
        imagePadding: imageStyle.padding,
        imageRadius: imageStyle.borderTopLeftRadius,
        imageCursor: imageStyle.cursor,
      };
      activeProbe.remove();
      imageButton.remove();
      // Pinkie night: only [data-pinkie-night], no data-theme-mode="dark".
      const root = document.documentElement;
      const savedMode = root.getAttribute("data-theme-mode");
      const savedNight = root.getAttribute("data-pinkie-night");
      root.removeAttribute("data-theme-mode");
      root.setAttribute("data-pinkie-night", "");
      const lightbox = document.createElement("div");
      lightbox.className = "pld-lightbox";
      panel.append(lightbox);
      const labRoot = panel.querySelector(".pld-root");
      const night = {
        paper: labRoot
          ? getComputedStyle(labRoot).getPropertyValue("--pld-paper").replace(/\s+/g, "")
          : null,
        lightbox: getComputedStyle(lightbox).backgroundColor,
      };
      lightbox.remove();
      if (savedMode === null) {
        root.removeAttribute("data-theme-mode");
      } else {
        root.setAttribute("data-theme-mode", savedMode);
      }
      if (savedNight === null) {
        root.removeAttribute("data-pinkie-night");
      } else {
        root.setAttribute("data-pinkie-night", savedNight);
      }
      return {
        cascade,
        night,
        box: [panelBox.left, panelBox.top, panelBox.right, panelBox.bottom].map(Math.round),
        covered: covered.slice(0, 8),
        // pointer-events:none overlays (the sprite) are invisible to elementFromPoint.
        overlayHits: blockers
          .map((el) => [el, el.getBoundingClientRect()])
          .filter(([el, r]) => !panel.contains(el) && crosses(r))
          .map(
            ([el, r]) =>
              `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} ` +
              [r.left, r.top, r.right, r.bottom].map(Math.round).join(","),
          ),
        // run 48036775219: the first lab's figure must be whole inside the panel.
        figureCut: figure
          ? Math.round(
              Math.max(
                panelBox.top - figure.getBoundingClientRect().top,
                figure.getBoundingClientRect().bottom - panelBox.bottom,
              ),
            )
          : null,
        overlap: composer
          ? Math.round(panelBox.bottom - composer.getBoundingClientRect().top)
          : null,
        surface: getComputedStyle(panel).backgroundColor,
        labs: panel.querySelectorAll(".pld-root").length,
        memory: panel.querySelectorAll(".pld-memory").length,
        counterQ: counter.data.visual.state.q,
        legacy: Object.hasOwn(window, "__pinkieLearningDevices"),
        figureRadius: figure ? getComputedStyle(figure).borderTopLeftRadius : null,
      };
    });
    console.log(`k6-learning-devices: ${JSON.stringify(report)}`);
    if (report.legacy) {
      throw new Error("legacy __pinkieLearningDevices still installed");
    }
    if (report.labs !== 2 || report.memory !== 1 || report.counterQ !== 0) {
      throw new Error(
        `native device renderer did not draw as expected (${JSON.stringify(report)})`,
      );
    }
    if (report.figureRadius !== "12px") {
      throw new Error(`learning-devices.css not applied (${report.figureRadius})`);
    }
    // kreview @22dc1210 / mac-review @0309e8d2: without priority flags the device rules must outrank
    // the host .pinkie-il-button rules by specificity.
    const c = report.cascade;
    if (
      !c.bitHostClass ||
      c.bitMinHeight !== "32px" ||
      c.bitBackground !== c.activeBackground ||
      c.imagePadding !== "0px" ||
      c.imageRadius !== "12px" ||
      c.imageCursor !== "zoom-in"
    ) {
      throw new Error(`host button rules override learning-devices.css ${JSON.stringify(c)}`);
    }
    // run 48155119697: Chromium serialises the custom property as #211c2be6 (= rgba(33, 28, 43, 0.9)),
    // so compare parsed channels instead of the text.
    if (
      !sameColor(report.night.paper, [33, 28, 43, 0.9]) ||
      !sameColor(report.night.lightbox, [33, 27, 42, 1])
    ) {
      throw new Error(
        `Pinkie night ([data-pinkie-night] only) not applied ${JSON.stringify(report.night)}`,
      );
    }
    // run 47986919500: top bar pills, search ring, icon rail and the Pinkie sprite covered labels.
    if (report.overlayHits.length > 0) {
      throw new Error(`device panel still crosses overlays ${JSON.stringify(report.overlayHits)}`);
    }
    const [left, top, right, bottom] = report.box;
    if (right - left < 340 || bottom - top < 320) {
      throw new Error(`device panel box too small after trims ${JSON.stringify(report)}`);
    }
    if (report.figureCut === null || report.figureCut > 0) {
      throw new Error(`zener figure is cut off by ${report.figureCut}px`);
    }
    if (report.covered.length > 0) {
      throw new Error(`device panel labels are covered: ${report.covered.join(" | ")}`);
    }
    if (report.overlap !== null && report.overlap > 0) {
      throw new Error(`device panel overlaps the composer by ${report.overlap}px`);
    }
    if (/rgba\(.*,\s*0(?:\.\d+)?\)$|transparent/.test(report.surface)) {
      throw new Error(`device panel surface is not opaque (${report.surface})`);
    }
    if (blocked.size === 0) {
      throw new Error("k6-learning-devices: legacy device injections were never requested");
    }
    console.log(`k6-learning-devices: blocked ${[...blocked].join(", ")}`);
    await page.waitForTimeout(300);
  },
});

// "#rrggbb[aa]" / "rgb[a](r, g, b[, a])" -> [r, g, b, a], or null.
function parseColor(text) {
  const value = String(text ?? "").trim();
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    const alpha = hex[2] ? Number.parseInt(hex[2], 16) / 255 : 1;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
  }
  const fn = /^rgba?\(([^)]*)\)$/i.exec(value);
  if (!fn) {
    return null;
  }
  const parts = fn[1]
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) {
    return null;
  }
  return [parts[0], parts[1], parts[2], parts[3] ?? 1];
}

function sameColor(text, expected) {
  const got = parseColor(text);
  return (
    got !== null &&
    got.slice(0, 3).every((channel, i) => channel === expected[i]) &&
    Math.abs(got[3] - expected[3]) < 0.01
  );
}
