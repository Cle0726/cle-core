// Run with: node --import tsx tools/pr-shots/metre-settings-plain.mjs --out shots
// Metre settings page: labels, controls and status only. The Pinkie settings
// injection paints gray explanatory copy under almost every card and row;
// ui/src/styles/boot/750-metre-settings-plain.css hides only the static explanation
// nodes under html[data-laolao-mode="metre"], leaving the five Pinkie modes
// untouched and every live status (allow-list status/errors, empty states,
// kernel version, effective proxy, connected project, engine note, …) visible.
//
// Pinkie mode only, real installed bundle. The matching legacy files are NOT
// blocked: the shot must prove the native CSS overrides the still-shipped
// injected stylesheet (the explanatory DOM nodes remain, hidden by our rules).
// Shots (1440 / 820 x day / night, settings popover open in Metre mode):
//   metre-settings-plain             top of the page
//   metre-settings-plain-permissions …能做什么 / 外观与声音
//   metre-settings-plain-connect     连接 / 浏览器网络
//   metre-settings-plain-about       关于与更新
//   metre-settings-plain-connectors  连接器 (connector panel, `pk-settings__` prefix)
//   metre-settings-plain-allow       允许的命令, with a forced read error
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("metre-settings-plain.mjs needs SHOTS_MODE=pinkie");
}

const sessionKey = "agent:metre:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    // An empty Metre allow-list (shape as k4-external-perm-tiers.mjs): its
    // empty state "清单是空的。" and level status must show.
    "exec.approvals.get": {
      path: "/mock/exec-approvals.json",
      exists: true,
      hash: "mock-hash-empty",
      file: {
        version: 1,
        defaults: { security: "allowlist", ask: "on-miss" },
        agents: {},
      },
    },
  },
};

// At 820 the collapsed sidebar keeps the gear in layout but off-screen, so
// Playwright still calls it "visible"; check its box against the viewport.
function gearOnScreen(selector) {
  const el = document.querySelector(selector);
  if (!el) {
    return false;
  }
  const r = el.getBoundingClientRect();
  return (
    r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  );
}

const GEAR = 'a.sidebar-footer-icon[aria-label="设置"]';

async function openSettings(page) {
  const gear = page.locator(GEAR).first();
  const toggle = page.locator(".topbar-nav-toggle").first();
  await gear.waitFor({ state: "attached", timeout: 30_000 });
  if (!(await page.evaluate(gearOnScreen, GEAR)) && (await toggle.isVisible())) {
    await toggle.click();
    await page.waitForFunction(gearOnScreen, GEAR, { timeout: 30_000 });
  }
  await gear.click({ timeout: 30_000 });
  await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "true") {
    await toggle.click();
  }
}

async function openMetreSettings(page) {
  // captureShots seeds project mode; boot straight into Metre as
  // k6-metre-settings-trim.mjs does.
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
    const apply = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
    {
      apply();
    }
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        apply();
      }
    });
  });
  await page.reload();
  await page
    .locator('html[data-laolao-mode="metre"]')
    .waitFor({ state: "attached", timeout: 30_000 });
  await openSettings(page);
  const panel = page.locator("#laolao-user-settings");
  await panel.locator(".pinkie-user-settings__card").first().waitFor({ timeout: 30_000 });
  // Late mount: the Metre allow-list card (metre-allow.ts). The game-fx
  // reduced-motion note is not awaited: nothing in cle-core calls fx.ts
  // buildSettings(), so the settings page may not have it.
  await panel
    .locator(".pk-metre-allow .pk-metre-allow__status")
    .first()
    .waitFor({ state: "attached", timeout: 30_000 });
  // The card first paints "正在读…" or, while the sidebar gateway is still coming
  // up, a warn status; only a loaded empty list paints "清单是空的。". Wait for
  // that, re-reading while the status is a warning (k6-metre-allow likewise
  // waits for the gateway before trusting the card).
  await page.waitForFunction(
    () => typeof globalThis.Pinkie?.metreAllow?.reload === "function",
    null,
    {
      timeout: 30_000,
    },
  );
  try {
    await page.waitForFunction(
      () => {
        const card = document.querySelector("#laolao-user-settings .pk-metre-allow");
        const notes = card ? [...card.querySelectorAll(".pinkie-user-settings__soft-note")] : [];
        const empty = notes.some((n) => n.textContent.trim() === "清单是空的。");
        const status = card?.querySelector(".pk-metre-allow__status");
        if (!empty && status?.dataset.tone === "warn") {
          void globalThis.Pinkie.metreAllow.reload();
        }
        return empty;
      },
      null,
      { timeout: 30_000, polling: 1000 },
    );
  } catch (error) {
    const status = await page.evaluate(() => {
      const node = document.querySelector("#laolao-user-settings .pk-metre-allow__status");
      return { text: node?.textContent?.trim() ?? null, tone: node?.dataset.tone ?? null };
    });
    throw new Error(`allow-list never showed its empty state: ${JSON.stringify(status)}`, {
      cause: error,
    });
  }
  assert.equal(
    await page.evaluate(() => document.documentElement.dataset.laolaoMode),
    "metre",
    "shots must be taken in Metre mode",
  );
}

// Runs in the page. Finds the shipped Metre copy rule, then classifies nodes.
function auditInPage() {
  const host = document.querySelector("#laolao-user-settings");
  if (!host) {
    throw new Error("settings host missing");
  }
  const rules = [];
  const explainRules = [];
  const walk = (list) => {
    for (const rule of list) {
      if (rule.cssRules) {
        walk(rule.cssRules);
      }
      const sel = rule.selectorText || "";
      if (
        !sel.includes('data-laolao-mode="metre"') ||
        !sel.includes("#laolao-user-settings") ||
        rule.style?.display !== "none"
      ) {
        continue;
      }
      if (sel.includes("pinkie-user-settings__intro-copy")) {
        rules.push(sel);
      } else if (sel.includes("pk-metre-allow__status") && sel.includes('data-kind="explain"')) {
        explainRules.push(sel);
      }
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walk(sheet.cssRules);
    } catch {
      // cross-origin sheet
    }
  }
  const copyRule = rules[0] || "";
  const q = (sel) => [...host.querySelectorAll(sel)];
  const cardByTitle = (title) =>
    q(".pinkie-user-settings__card").find(
      (c) => c.querySelector(".pinkie-user-settings__card-title")?.textContent?.trim() === title,
    );
  const directNotes = (c) =>
    c ? [...c.children].filter((n) => n.matches(".pinkie-user-settings__soft-note")) : [];
  // Live text the rule must never hide. Required ones must exist in the bundle.
  const required = {
    allowStatus: q(".pk-metre-allow__status"),
    allowEmpty: q(".pk-metre-allow .pinkie-user-settings__soft-note").filter(
      (n) => n.textContent.trim() === "清单是空的。",
    ),
    guardDetail: q(".pinkie-user-settings__guard-detail"),
    kernelNote: q(".pinkie-user-settings__soft-note").filter((n) =>
      n.textContent.trim().startsWith("C.le. 内核 "),
    ),
    messagingBound: q(".pinkie-user-settings__messaging-bound"),
    proxyEffective: directNotes(cardByTitle("浏览器网络")),
    engineNote: q(".pk-eng-settings-note"),
    counter: q(".pinkie-user-settings__counter"),
    statusLines: q(".pinkie-user-settings__status"),
    // Connector panel (connector-panel.ts, `pk-settings__` prefix).
    connectorStatus: q("#pinkie-connectors .pk-cap__status"),
  };
  const optional = {
    // Only when game-fx settings are mounted; checked for "not hidden by us".
    gamefxReduced: q(".pk-gamefx-reduced"),
    qrGuides: q(
      ".pinkie-user-settings__messaging-panel > .pinkie-user-settings__soft-note, .pinkie-user-settings__wechat > .pinkie-user-settings__soft-note",
    ),
    liveRegions: q('[aria-live], [role="status"], [role="alert"]'),
    feedback: q(
      "#pinkie-feedback-card .pinkie-user-settings__card-hint, #pinkie-feedback-card .pinkie-user-settings__hint",
    ),
    apps: q(".pk-apps-list .pinkie-user-settings__hint"),
    allowRows: q(".pk-metre-allow .pinkie-user-settings__hint"),
    // A connected server's address line.
    connectorMeta: q(".pk-conn__meta"),
  };
  const explainRule = explainRules[0] || "";
  // Allow-list status restating the list rule (metre-allow.ts data-kind).
  const allowExplain = required.allowStatus.filter((n) => n.dataset.kind === "explain");
  const matched = (n) =>
    (Boolean(copyRule) && n.matches(copyRule)) || (Boolean(explainRule) && n.matches(explainRule));
  const isVisible = (node) => {
    const style = getComputedStyle(node);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) !== 0 &&
      node.getClientRects().length > 0
    );
  };
  const isExplain = (n) => allowExplain.includes(n);
  const liveSet = new Set(
    [...Object.values(required), ...Object.values(optional)].flat().filter((n) => !isExplain(n)),
  );
  const missing = Object.entries(required)
    .filter(([, nodes]) => nodes.length === 0)
    .map(([name]) => name);
  const hiddenLive = [];
  for (const [name, nodes] of Object.entries({ ...required, ...optional })) {
    for (const n of nodes) {
      if (!isExplain(n) && matched(n)) {
        hiddenLive.push(`${name}: ${n.textContent.trim().slice(0, 40)}`);
      }
    }
  }
  // Both settings prefixes: the injection's `pinkie-user-settings__` and the
  // connector panel's `pk-settings__`, plus the connector recipe subtitles.
  const copyClasses = ["pinkie-user-settings__", "pk-settings__"]
    .flatMap((prefix) =>
      ["intro-copy", "card-hint", "hint", "soft-note", "preset-detail"].map(
        (c) => `.${prefix}${c}`,
      ),
    )
    .concat(".pk-cap__recipe-copy > small");
  // Not copy classes but the same kind of noise: the lone plug icon above the
  // connector title, and a Feishu / QQ "使用已有机器人" disclosure whose
  // inputs are disabled (channel not ready) — a label with no control.
  const connectorIcon = q("#pinkie-connectors > .pk-settings__card-header > .pk-settings__icon");
  // Not ready = inputs disabled (unavailable) or the channel status is an error
  // (state could not be read); the status line comes after the disclosure.
  const manualOrphans = q(".pinkie-user-settings__messaging-manual:not([open])").filter(
    (d) =>
      d.querySelector(".pinkie-user-settings__messaging-input:disabled") ||
      d.parentElement?.querySelector(':scope > .pinkie-user-settings__status[data-state="error"]'),
  );
  const manualAll = q(".pinkie-user-settings__messaging-manual").length;
  const copyNodes = [
    ...q(copyClasses.join(", ")).filter((n) => !liveSet.has(n)),
    ...allowExplain,
    ...connectorIcon,
    ...manualOrphans,
  ];
  const connectorCopy = q(
    "#pinkie-connectors > .pk-settings__card-hint, #pinkie-connectors .pk-cap__recipe-copy > small, #pinkie-connectors > .pk-settings__card-header > .pk-settings__icon",
  );
  const visibleCopy = copyNodes.filter(isVisible).map((n) => n.textContent.trim().slice(0, 40));
  const hiddenCopy = copyNodes.filter((n) => matched(n)).length;
  return {
    ruleCount: rules.length,
    explainRuleCount: explainRules.length,
    allowExplain: allowExplain.length,
    allowExplainHidden: allowExplain.filter((n) => matched(n) && !isVisible(n)).length,
    // Any other allow-list status (error, "正在读…", level state) must show.
    allowStateHidden: required.allowStatus
      .filter((n) => !isExplain(n) && !isVisible(n))
      .map((n) => n.textContent.trim().slice(0, 40)),
    connectorIcon: connectorIcon.length,
    manualAll,
    manualOrphans: manualOrphans.length,
    manualOrphansHidden: manualOrphans.filter((n) => matched(n) && !isVisible(n)).length,
    missing,
    hiddenLive,
    visibleCopy,
    hiddenCopy,
    copyNodes: copyNodes.length,
    connectorCopy: connectorCopy.length,
    connectorCopyHidden: connectorCopy.filter((n) => matched(n) && !isVisible(n)).length,
    counts: Object.fromEntries(
      Object.entries({ ...required, ...optional }).map(([k, v]) => [k, v.length]),
    ),
    visibleTitles: q(".pinkie-user-settings__card-title").filter(isVisible).length,
    visibleSwitches: q('[role="switch"]').filter(isVisible).length,
    kernelText: required.kernelNote[0]?.textContent.trim() ?? "",
    kernelShown: required.kernelNote.some(isVisible),
    allowEmptyShown: required.allowEmpty.some(isVisible),
  };
}

// Each card's gap between its last visible child and its bottom border, with
// the Metre copy rule on and then temporarily removed. Equal gaps prove the
// bottom space is the injection's own empty status line, not this rule.
function bottomGapsInPage() {
  const host = document.querySelector("#laolao-user-settings");
  const gaps = () =>
    [...host.querySelectorAll(".pinkie-user-settings__card")].map((card) => {
      const kids = [...card.children].filter((n) => n.getClientRects().length > 0);
      const last = kids.at(-1);
      const bottom = card.getBoundingClientRect().bottom;
      return {
        title: card.querySelector(".pinkie-user-settings__card-title")?.textContent?.trim() ?? "",
        last: last ? last.className.split(/\s+/)[0].replace("pinkie-user-settings__", "") : "",
        gap: last ? Math.round(bottom - last.getBoundingClientRect().bottom) : 0,
      };
    });
  let target = null;
  for (const sheet of document.styleSheets) {
    let list;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    for (let i = 0; i < list.length; i++) {
      const sel = list[i].selectorText || "";
      if (
        sel.includes('data-laolao-mode="metre"') &&
        sel.includes("pinkie-user-settings__intro-copy")
      ) {
        target = { sheet, index: i, text: list[i].cssText };
      }
    }
  }
  if (!target) {
    throw new Error("Metre copy rule not found");
  }
  const withRule = gaps();
  target.sheet.deleteRule(target.index);
  const withoutRule = gaps();
  target.sheet.insertRule(target.text, target.index);
  const statusLast = withRule.filter((g) => g.last === "status").length;
  return { withRule, withoutRule, statusLast };
}

async function audit(page) {
  const result = await page.evaluate(auditInPage);
  console.log("[metre-settings-plain] audit", JSON.stringify(result));
  assert.equal(result.ruleCount, 1, "exactly one Metre copy rule must ship in the bundle");
  assert.deepEqual(result.missing, [], "every live status node must exist in the bundle");
  assert.deepEqual(result.hiddenLive, [], "the Metre copy rule must not match any live status");
  assert.ok(result.hiddenCopy >= 8, `static explanation must be hidden (got ${result.hiddenCopy})`);
  assert.deepEqual(result.visibleCopy, [], "Metre settings must show no explanatory copy");
  assert.equal(result.explainRuleCount, 1, "the allow-list explain rule must ship in the bundle");
  // The scenario's allowlist + on-miss empty file paints the rule restatement.
  assert.ok(result.allowExplain >= 1, "allow-list status must carry data-kind=explain");
  assert.equal(
    result.allowExplainHidden,
    result.allowExplain,
    "allow-list rule restatement must be hidden in Metre",
  );
  assert.deepEqual(result.allowStateHidden, [], "other allow-list states must show");
  assert.equal(result.connectorIcon, 1, "connector panel plug icon must exist");
  assert.equal(
    result.manualOrphansHidden,
    result.manualOrphans,
    "not-ready 使用已有机器人 disclosures must be hidden",
  );
  assert.ok(
    result.connectorCopy >= 6,
    `connector icon + hint + recipe subtitles (got ${result.connectorCopy})`,
  );
  assert.equal(
    result.connectorCopyHidden,
    result.connectorCopy,
    "connector panel explanations must be hidden by the Metre copy rule",
  );
  assert.ok(result.visibleTitles >= 5, `card labels must stay (got ${result.visibleTitles})`);
  assert.ok(result.visibleSwitches >= 4, `controls must stay (got ${result.visibleSwitches})`);
  assert.ok(result.kernelShown, `kernel version line must show (got "${result.kernelText}")`);
  assert.ok(result.allowEmptyShown, "allow-list empty state must show");
  return result;
}

async function scrollToTitle(page, title) {
  await page.evaluate((t) => {
    const card = [
      ...document.querySelectorAll("#laolao-user-settings .pinkie-user-settings__card"),
    ].find((c) => {
      // Metre mode swaps the brand word at runtime; match by title suffix.
      const text = c.querySelector(".pinkie-user-settings__card-title")?.textContent?.trim() ?? "";
      return text === t || text.endsWith(t);
    });
    if (!card) {
      throw new Error(`card missing: ${t}`);
    }
    card.scrollIntoView({ block: "start" });
  }, title);
  await page.evaluate(
    () =>
      new Promise((r) => {
        requestAnimationFrame(() => r());
      }),
  );
}

const common = { route: "chat", scenario };

await captureShots({
  ...common,
  name: "metre-settings-plain",
  setup: async ({ page, width, theme }) => {
    await openMetreSettings(page);
    await audit(page);
    const gaps = await page.evaluate(bottomGapsInPage);
    console.log(`[metre-settings-plain] bottom gaps ${width}-${theme}`, JSON.stringify(gaps));
    assert.deepEqual(
      gaps.withRule.map((g) => g.gap),
      gaps.withoutRule.map((g) => g.gap),
      "card bottom spacing must not change because of the Metre copy rule",
    );
    assert.ok(gaps.statusLast >= 3, "cards end in the injection's status line");
  },
});

for (const [suffix, title] of [
  ["permissions", "能做什么"],
  ["connect", "连接"],
  ["about", "关于与更新"],
]) {
  await captureShots({
    ...common,
    name: `metre-settings-plain-${suffix}`,
    setup: async ({ page }) => {
      await openMetreSettings(page);
      if (suffix === "connect") {
        // This scenario has no Feishu / QQ backend: both channels settle as
        // "未就绪" (disabled inputs or an error status). Wait for that, so the
        // orphan-label check below runs on settled state, not before it.
        await page.waitForFunction(
          () => {
            const all = [
              ...document.querySelectorAll(
                "#laolao-user-settings .pinkie-user-settings__messaging-manual",
              ),
            ];
            return (
              all.length >= 2 &&
              all.every(
                (d) =>
                  d.querySelector(".pinkie-user-settings__messaging-input:disabled") ||
                  d.parentElement?.querySelector(
                    ':scope > .pinkie-user-settings__status[data-state="error"]',
                  ),
              )
            );
          },
          null,
          { timeout: 30_000 },
        );
      }
      await scrollToTitle(page, title);
      const result = await audit(page);
      if (suffix === "connect") {
        assert.ok(
          result.manualOrphans >= 2 && result.manualOrphans === result.manualAll,
          `Feishu + QQ 使用已有机器人 must be hidden while not ready (${result.manualOrphans}/${result.manualAll})`,
        );
      }
    },
  });
}

await captureShots({
  ...common,
  name: "metre-settings-plain-connectors",
  setup: async ({ page }) => {
    await openMetreSettings(page);
    const panel = page.locator("#laolao-user-settings #pinkie-connectors");
    await panel.waitFor({ state: "attached", timeout: 30_000 });
    await panel.evaluate((node) => node.scrollIntoView({ block: "start" }));
    await page.evaluate(
      () =>
        new Promise((r) => {
          requestAnimationFrame(() => r());
        }),
    );
    await audit(page);
  },
});

await captureShots({
  ...common,
  name: "metre-settings-plain-allow",
  setup: async ({ page }) => {
    await openMetreSettings(page);
    // Force the allow-list read to fail; the warn status must stay visible.
    const status = await page.evaluate(async () => {
      const sidebar = globalThis["__laolaoSidebar"];
      const original = sidebar.gwRequest;
      sidebar.gwRequest = function (method, ...rest) {
        if (method === "exec.approvals.get") {
          return Promise.reject(new Error("mock gateway down"));
        }
        return original.call(this, method, ...rest);
      };
      await window.Pinkie.metreAllow.reload();
      const node = document.querySelector("#laolao-user-settings .pk-metre-allow__status");
      node.closest(".pk-metre-allow").scrollIntoView({ block: "end" });
      const style = getComputedStyle(node);
      return {
        text: node.textContent.trim(),
        tone: node.dataset.tone,
        display: style.display,
        height: node.getBoundingClientRect().height,
      };
    });
    console.log("[metre-settings-plain] allow error", JSON.stringify(status));
    assert.match(status.text, /^读不到审批设置/, "allow-list read error must be shown");
    assert.equal(status.tone, "warn");
    assert.notEqual(status.display, "none", "allow-list error status must not be hidden");
    assert.ok(status.height > 0, "allow-list error status must take space");
    await page.evaluate(
      () =>
        new Promise((r) => {
          requestAnimationFrame(() => r());
        }),
    );
  },
});
