#!/usr/bin/env node
// Composer while a run is going: the "立即追加 / 结束后发" toggle must not cover
// the model / effort / 极致思考 / context controls at any width, and the effort
// slider must stay usable and say where the new level starts.
//
// The log carries the numbers (COMPOSER_RECT / COMPOSER_EFFORT lines); the
// script fails after all passes when something overlaps or cannot be clicked.
//
// Usage: node --import tsx tools/pr-shots/composer-running-controls.mjs --out shots
import { captureShots, enterMetreMode } from "./lib.mjs";

const now = Date.now();
const WIDTHS = [1440, 1180, 1024, 820, 720, 600, 420];
const MODEL = { provider: "openai", id: "gpt-5.5", name: "GPT-5.5", reasoning: true };
const LEVELS = ["off", "low", "medium", "high"].map((id) => ({ id, label: id }));

const failures = [];

function scenarioFor(sessionKey, activeMode) {
  return {
    assistantName: "Pinkie",
    sessionKey,
    activeMode,
    models: [MODEL],
    historyMessages: [
      { role: "user", content: [{ type: "text", text: "帮我整理一下笔记。" }], timestamp: now - 60_000 },
    ],
    methodResponses: {
      "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
      "sessions.patch": {
        ok: true,
        path: "",
        key: sessionKey,
        entry: { sessionId: "s", thinkingLevel: "high" },
        resolved: { modelProvider: "openai", model: "gpt-5.5", liveThinking: "next-step" },
      },
    },
  };
}

async function startRun(page, gateway, sessionKey, hasToggle) {
  await gateway.patchSession(sessionKey, { thinkingLevels: LEVELS, thinkingLevel: "low" });
  const input = page.locator(".agent-chat__input textarea");
  await input.waitFor({ timeout: 30_000 });
  await input.fill("把上周的数据对一下");
  await page.locator(".agent-chat__input .chat-send-btn").first().click();
  const request = await gateway.waitForRequest("chat.send");
  const runId = request.params.idempotencyKey;
  await gateway.patchSession(sessionKey, {
    activeRunIds: [runId],
    hasActiveRun: true,
    status: "running",
  });
  await gateway.emitGatewayEvent("agent", {
    runId,
    sessionKey,
    stream: "lifecycle",
    data: { phase: "start" },
  });
  // Metre has no follow-up queue by design, so there the stop key marks the run.
  await page
    .locator(
      hasToggle
        ? ".agent-chat__input .laolao-followup-mode-btn"
        : ".agent-chat__input .chat-send-btn--stop",
    )
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
  return input;
}

/** Rects of every control on the composer, the pairs that intersect, and what cannot be hit. */
async function measure(page) {
  return await page.evaluate(() => {
    const root = document.querySelector(".agent-chat__input");
    const picks = {
      followup: ".laolao-followup-mode-btn",
      stop: ".chat-send-btn--stop",
      send: ".chat-send-btn:not(.chat-send-btn--stop)",
      model: ".chat-composer-model-control summary",
      effort: ".pinkie-effort-trigger, .cle-native-model-picker__switch",
      deepThink: ".laolao-deep-think-btn",
      context: ".laolao-context-viewer > summary, .context-usage",
      text: ".agent-chat__composer-combobox textarea",
    };
    const found = {};
    for (const [name, selector] of Object.entries(picks)) {
      const element = [...(root?.querySelectorAll(selector) ?? [])].find((node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
      });
      if (element) {
        found[name] = { element, rect: element.getBoundingClientRect() };
      }
    }
    const names = Object.keys(found);
    const overlaps = [];
    for (let i = 0; i < names.length; i += 1) {
      for (let j = i + 1; j < names.length; j += 1) {
        const a = found[names[i]].rect;
        const b = found[names[j]].rect;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 1 && h > 1) {
          overlaps.push(`${names[i]}×${names[j]} ${Math.round(w)}x${Math.round(h)}`);
        }
      }
    }
    const blocked = names
      .filter((name) => name !== "text")
      .filter((name) => {
        const { element, rect } = found[name];
        const hit = document.elementFromPoint(
          (rect.left + rect.right) / 2,
          (rect.top + rect.bottom) / 2,
        );
        return !(hit && (element === hit || element.contains(hit)));
      });
    const rects = Object.fromEntries(
      names.map((name) => {
        const r = found[name].rect;
        return [name, [r.left, r.top, r.width, r.height].map(Math.round).join(",")];
      }),
    );
    return { rects, overlaps, blocked };
  });
}

function record(tag, result, hasToggle) {
  console.log(`COMPOSER_RECT ${tag} ${JSON.stringify(result)}`);
  if (hasToggle && !result.rects.followup) {
    failures.push(`${tag}: no follow-up toggle`);
  }
  if (result.overlaps.length || result.blocked.length) {
    failures.push(`${tag}: overlap ${result.overlaps.join(" ")} blocked ${result.blocked.join(" ")}`);
  }
}

/** Records the pointer events and every open / close of the picker, with the caller. */
async function traceEffort(page) {
  await page.evaluate(() => {
    const details = document.querySelector(".agent-chat__input details.chat-controls__model");
    const log = [];
    window.__effort = { details, log };
    const top = () =>
      Math.round(
        document.querySelector(".agent-chat__input .pinkie-effort-trigger")?.getBoundingClientRect()
          .top ?? -1,
      );
    for (const type of ["pointerdown", "pointerup", "click"]) {
      document.addEventListener(
        type,
        (event) => log.push(`${type} ${String(event.target.className).slice(0, 40)} top=${top()}`),
        { capture: true, once: true },
      );
    }
    if (!details) {
      return;
    }
    const note = (what) => {
      const by = new Error().stack
        .split("\n")
        .slice(2, 5)
        .map((line) => line.trim().replace(/https?:\/\/[^/]+/, ""))
        .join(" < ");
      log.push(`${what} ${by}`);
    };
    const native = Object.getOwnPropertyDescriptor(HTMLDetailsElement.prototype, "open");
    Object.defineProperty(details, "open", {
      configurable: true,
      get: () => native.get.call(details),
      set: (value) => {
        note(`open=${value}`);
        native.set.call(details, value);
      },
    });
    for (const method of ["setAttribute", "removeAttribute", "toggleAttribute"]) {
      const original = details[method];
      details[method] = function (name, ...rest) {
        if (name === "open") {
          note(method);
        }
        return original.call(this, name, ...rest);
      };
    }
  });
}

/** Opens the effort slider and says whether it can be moved, with the reason when not. */
async function openEffort(page) {
  const trigger = page.locator(".agent-chat__input .pinkie-effort-trigger").first();
  await trigger.waitFor({ timeout: 10_000 }).catch(() => {});
  if (!(await trigger.isVisible().catch(() => false))) {
    return { usable: false, why: "no effort button" };
  }
  await traceEffort(page);
  await trigger.click();
  const range = page.locator(".agent-chat__input .chat-controls__reasoning-range:visible").first();
  const usable = await range
    .waitFor({ timeout: 10_000 })
    .then(async () => await range.isEnabled())
    .catch(() => false);
  if (usable) {
    return { usable, range };
  }
  const why = await page.evaluate(() => {
    const trace = window.__effort;
    const now = document.querySelector(".agent-chat__input details.chat-controls__model");
    return {
      open: now?.open ?? null,
      view: now?.dataset.pinkiePickerView ?? now?.dataset.clePickerView ?? null,
      replaced: trace?.details !== now,
      log: trace?.log ?? [],
    };
  });
  return { usable, why };
}

/** Opens the effort slider during the run, moves it and reports what the page says. */
async function changeEffort(page, gateway, tag, idleUsable) {
  const { usable, why, range } = await openEffort(page);
  if (!usable) {
    console.log(`COMPOSER_EFFORT ${tag} ${JSON.stringify({ usable, idleUsable, why })}`);
    // Only the run is this script's business: a width where the slider cannot be
    // used even when idle is logged above, not failed.
    if (idleUsable) {
      failures.push(`${tag}: effort slider missing or disabled during the run`);
    }
    return;
  }
  const before = (await gateway.getRequests("sessions.patch")).length;
  await range.focus();
  await range.press("End");
  await range.press("ArrowLeft");
  // The native picker saves on its button; the legacy one saves by itself.
  const save = page.locator(".agent-chat__input .chat-controls__picker-actions .primary:visible");
  if (await save.count()) {
    await save.first().click();
  }
  await page.waitForTimeout(900);
  const patches = (await gateway.getRequests("sessions.patch"))
    .slice(before)
    .map((request) => request.params);
  const said = await page.evaluate(() => ({
    toast: [...document.querySelectorAll(".laolao-toast")].map((node) => node.textContent).join(" "),
    note: document.querySelector(".chat-controls__live-note")?.textContent?.trim() ?? null,
  }));
  console.log(`COMPOSER_EFFORT ${tag} ${JSON.stringify({ usable, patches, ...said })}`);
  if (!patches.some((params) => "thinkingLevel" in params)) {
    failures.push(`${tag}: no thinkingLevel patch during the run`);
  } else if (!said.toast.includes("起用")) {
    failures.push(`${tag}: nothing says where the new level starts`);
  }
}

async function pass(name, sessionKey, activeMode, extra, hasToggle = true) {
  await captureShots({
    name,
    route: "chat",
    scenario: scenarioFor(sessionKey, activeMode),
    widths: WIDTHS,
    ready: ".agent-chat__input textarea",
    async setup({ page, gateway, width, theme }) {
      await extra?.(page);
      const triesEffort = width === 1440 || width === 820 || width === 420;
      let idleUsable = false;
      if (triesEffort) {
        await gateway.patchSession(sessionKey, { thinkingLevels: LEVELS, thinkingLevel: "low" });
        await page.waitForTimeout(400);
        const idle = await openEffort(page);
        idleUsable = idle.usable;
        console.log(
          `COMPOSER_IDLE_EFFORT ${name} ${width} ${theme} ${JSON.stringify({ usable: idle.usable, why: idle.why })}`,
        );
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
      }
      if (width === 420) {
        // Same width with a draft but no run: tells a typing problem from a run problem.
        const draft = page.locator(".agent-chat__input textarea");
        await draft.fill("顺便把上周的数据也对一下，改完告诉我哪几个数字不一样，再按项目分一下组");
        await page.waitForTimeout(400);
        const typed = await openEffort(page);
        console.log(
          `COMPOSER_TYPED_IDLE_EFFORT ${name} ${width} ${theme} ${JSON.stringify({ usable: typed.usable, why: typed.why })}`,
        );
        await page.keyboard.press("Escape");
        await draft.fill("");
        await page.waitForTimeout(200);
      }
      const input = await startRun(page, gateway, sessionKey, hasToggle);
      await page.waitForTimeout(600);
      const tag = `${name} ${width} ${theme}`;
      record(`${tag} empty`, await measure(page), hasToggle);
      await input.fill("顺便把上周的数据也对一下，改完告诉我哪几个数字不一样，再按项目分一下组");
      await page.waitForTimeout(400);
      record(`${tag} typed`, await measure(page), hasToggle);
      if (triesEffort) {
        await changeEffort(page, gateway, tag, idleUsable);
        await page.keyboard.press("Escape");
      }
    },
  });
}

await pass("composer-running", "agent:main:main", "project");
await pass("composer-running-chat", "agent:main:main", "chat");
await pass("composer-running-metre", "agent:metre:main", "metre", enterMetreMode, false);

if (failures.length) {
  console.log(`COMPOSER_FAILURES\n${failures.join("\n")}`);
  process.exitCode = 1;
}
