// K6 · laolao-sidebar-surface parity: the native sidebar surface
// (ui/src/styles/sidebar-surface.css) must paint the app sidebar on its own.
//
// Legacy injection blocked: every request for
//   laolao-sidebar-surface.css
// is answered with an empty stylesheet before the measured reload.
//
// For each viewport/theme the script reads computed styles of native sidebar
// DOM twice — once with the injection (first load) and once with it blocked —
// and fails when a structural property (box, spacing, radius, type) differs.
// Colours are logged, not asserted: native uses theme tokens where the
// injection used literals. Rules that only style injection-created DOM
// (#laolao-session-manager, search dialog, connection status) are out of
// scope here; see the parity ledger in sidebar-surface.test.ts.
import { captureShots } from "./lib.mjs";

const BLOCKED_RE = /\/laolao-sidebar-surface\.css(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:project:main";

const PROBES = {
  newSession: ".sidebar .sidebar-new-session:not(.sidebar-new-session--worktree)",
  newSessionIcon: ".sidebar .sidebar-new-session .sidebar-new-session__icon",
  sidebar: "aside.sidebar",
  brand: ".sidebar .sidebar-brand",
  footerIcon: ".sidebar .sidebar-footer-icon",
  navItem: ".sidebar .nav-item",
  moreRow: ".sidebar .laolao-classic-more",
  moreLabel: ".sidebar .laolao-classic-more .nav-section__label-text",
};

const STRUCTURAL = [
  "display",
  "height",
  "min-height",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin-top",
  "margin-bottom",
  "border-top-width",
  "border-right-width",
  "border-top-left-radius",
  "font-size",
  "font-weight",
  "gap",
  "width",
  "letter-spacing",
  "text-transform",
];
const PAINT = ["color", "background-color", "background-image", "box-shadow", "backdrop-filter"];
// Logged, not asserted (coordinator 12-08 08:17, option A, same as metre-board):
// the legacy laolao-ui-subtraction.css:12 still sets
// `.laolao-classic-more { padding: 6px 8px !important }`, which outranks the
// native (non-!important) `0 10px` + 33px indent once the sidebar-surface
// injection is blocked. The native padding applies by itself when that
// injection goes offline (#653); restore these assertions then.
// Same class (coordinator 12-08 09:07): the legacy laolao-classic-shell.css:8
// `grid-template-columns: 258px ... !important` outranks the native 238px
// column (sidebar-surface.css, >=1101px) once the sidebar-surface injection is
// blocked, so the sidebar width and the two rows that follow it stay logged
// until laolao-classic-shell.css goes offline; restore these assertions then.
const LOG_ONLY_STRUCTURAL = new Set([
  "moreRow.padding-top",
  "moreRow.padding-right",
  "moreRow.padding-bottom",
  "moreRow.padding-left",
  "sidebar.width",
  "newSession.width",
  "brand.width",
]);

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "整理一下侧栏。" }], timestamp: now - 5000 },
    {
      role: "assistant",
      content: [{ type: "text", text: "好的，侧栏已经整理好了。" }],
      timestamp: now - 4000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        [sessionKey, "侧栏整理", now],
        ["agent:project:report", "周报草稿", now - 3_600_000],
        ["agent:project:trip", "出差行程", now - 86_400_000],
      ].map(([key, label, updatedAt]) => ({
        key,
        agentId: "project",
        kind: "direct",
        label,
        displayName: label,
        model: "gpt-5.5",
        modelProvider: "openai",
        lastMessagePreview: label,
        updatedAt,
      })),
    },
  },
};

async function measure(page) {
  return page.evaluate(
    ({ probes, props }) => {
      const out = {};
      for (const [name, selector] of Object.entries(probes)) {
        const el = document.querySelector(selector);
        if (!el) {
          out[name] = null;
          continue;
        }
        const style = getComputedStyle(el);
        out[name] = Object.fromEntries(props.map((prop) => [prop, style.getPropertyValue(prop)]));
      }
      return out;
    },
    { probes: PROBES, props: [...STRUCTURAL, ...PAINT] },
  );
}

// On a mist failure, name every rule that matches the probed sidebar and sets
// its background or backdrop-filter (sheet, selector, value, priority), plus
// any inline style, so the run itself shows what outranks the native mist.
async function mistSources(page) {
  return page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) {
      return ["sidebar probe not found"];
    }
    const props = ["backdrop-filter", "-webkit-backdrop-filter", "background", "background-image"];
    const out = [];
    const walk = (list, sheet, scope) => {
      for (const rule of list) {
        if (rule.cssRules && !rule.selectorText) {
          walk(rule.cssRules, sheet, rule.conditionText ?? rule.name ?? scope);
          continue;
        }
        if (!rule.selectorText || !rule.style) {
          continue;
        }
        let hit;
        try {
          hit = el.matches(rule.selectorText);
        } catch {
          hit = false;
        }
        if (!hit) {
          continue;
        }
        for (const prop of props) {
          const value = rule.style.getPropertyValue(prop);
          if (value) {
            const prio = rule.style.getPropertyPriority(prop);
            const where = scope ? ` @${scope}` : "";
            out.push(
              `${sheet}${where} :: ${rule.selectorText.slice(0, 200)} :: ${prop}: ${value.slice(0, 80)}${prio ? " !" + prio : ""}`,
            );
          }
        }
      }
    };
    for (const sheet of document.styleSheets) {
      const name = (sheet.href ?? "inline <style>").split("/").pop();
      try {
        walk(sheet.cssRules, name, "");
      } catch {
        out.push(`${name}: cssRules unreadable`);
      }
    }
    out.push(`inline style: ${el.getAttribute("style") ?? "(none)"}`);
    out.push(`sidebar probes matched: ${document.querySelectorAll(selector).length}`);
    return out;
  }, PROBES.sidebar);
}

async function waitForSidebar(page) {
  await page.locator(PROBES.newSession).first().waitFor({ state: "attached", timeout: 30_000 });
  await page
    .locator("#laolao-splash")
    .waitFor({ state: "hidden", timeout: 30_000 })
    .catch(() => {});
}

await captureShots({
  name: "k6-sidebar-surface",
  route: "chat",
  scenario,
  async setup({ page, width, theme }) {
    await waitForSidebar(page);
    const legacy = await measure(page);

    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      blocked.add(new URL(route.request().url()).pathname.split("/").pop());
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await waitForSidebar(page);
    if (!blocked.has("laolao-sidebar-surface.css")) {
      throw new Error("legacy laolao-sidebar-surface.css was not requested/blocked");
    }
    const native = await measure(page);

    const structural = [];
    const deferred = [];
    const paint = [];
    for (const name of Object.keys(PROBES)) {
      if (!legacy[name] || !native[name]) {
        if (legacy[name] || native[name]) {
          structural.push(`${name}: present only in one load`);
        }
        continue;
      }
      for (const prop of STRUCTURAL) {
        if (legacy[name][prop] !== native[name][prop]) {
          if (LOG_ONLY_STRUCTURAL.has(`${name}.${prop}`)) {
            deferred.push(
              `${name}.${prop}: legacy=${legacy[name][prop]} native=${native[name][prop]}`,
            );
            continue;
          }
          structural.push(
            `${name}.${prop}: legacy=${legacy[name][prop]} native=${native[name][prop]}`,
          );
        }
      }
      for (const prop of PAINT) {
        if (legacy[name][prop] !== native[name][prop]) {
          paint.push(`${name}.${prop}: legacy=${legacy[name][prop]} native=${native[name][prop]}`);
        }
      }
    }
    const tag = `k6-sidebar-surface ${width}-${theme}`;
    console.log(`${tag}: paint deltas (logged only): ${paint.length}`);
    for (const line of paint) {
      console.log(`  ~ ${line}`);
    }
    console.log(`${tag}: deferred structural deltas (logged only): ${deferred.length}`);
    for (const line of deferred) {
      console.log(`  ~ ${line}`);
    }
    if (structural.length) {
      throw new Error(
        `${tag}: native sidebar differs from the injection:\n  ${structural.join("\n  ")}`,
      );
    }

    // The native layer itself paints: quiet 32px new-session row and misted sidebar.
    const row = native.newSession;
    if (
      row.height !== "32px" ||
      row["border-top-left-radius"] !== "8px" ||
      row["font-weight"] !== "400"
    ) {
      throw new Error(`${tag}: native new-session row not painted: ${JSON.stringify(row)}`);
    }
    if (!/blur\(26px\)/.test(native.sidebar["backdrop-filter"])) {
      const sources = await mistSources(page);
      throw new Error(
        `${tag}: native sidebar mist missing: ${native.sidebar["backdrop-filter"]}\n  ${sources.join("\n  ")}`,
      );
    }
    console.log(`${tag}: structural parity ok (${Object.keys(PROBES).length} probes)`);
  },
});
