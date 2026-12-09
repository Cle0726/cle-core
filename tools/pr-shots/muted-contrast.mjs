// Secondary grey text contrast (ui/src/styles/boot/020-muted-contrast.css):
// composer placeholder (Pinkie 「这次要碧琪做什么？」, Metre 「要做什么？」),
// Metre 「Rest」 and the sidebar time 「刚刚」, day and night.
//
// Nothing is blocked: placeholder, 「Rest」 and the time are drawn by whichever
// owner is live (legacy injections on main); this change only re-points the
// colour tokens they read. Contrast is measured on real pixels: the script
// screenshots each text's box, decodes it on a blank scratch page (no CSP)
// and takes background = the most common pixel, text = the pixel with the
// highest WCAG contrast against it. It fails if any measured text is under
// 4.5:1.
//
// Passes:
//   muted-contrast-pinkie-*         Pinkie skin, project mode, 1440 / 820,
//     day / night: placeholder (required), sidebar time (when visible).
//   muted-contrast-metre-pinkie-*   Metre skin (agent:metre:* session),
//     1440 / 820, day / night: placeholder and 「Rest」 (required), 「刚刚」
//     (required at 1440, measured at 820 when the sidebar shows it);
//     additionally fails if Metre is not up or a Pinkie mode label is visible.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const MIN = 4.5;
const PINKIE_MODE_LABELS = ["唠嗑模式", "项目模式", "想法模式", "学习模式", "无限制模式"];

function scenarioFor(sessionKey, agentId) {
  return {
    assistantName: "Pinkie",
    sessionKey,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "把昨天的笔记整理一下。" }],
        timestamp: now - 30_000,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: "好的，已经按日期整理好了。" }],
        stopReason: "stop",
        timestamp: now - 20_000,
      },
    ],
    methodResponses: {
      "skills.status": {
        workspaceDir: "/mock/workspace",
        managedSkillsDir: "/mock/skills",
        skills: [],
      },
      // metre-lock would send a locked Metre back to chat.
      "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
      "sessions.list": {
        count: 1,
        defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
        path: "",
        ts: now,
        sessions: [
          {
            key: sessionKey,
            agentId,
            kind: "direct",
            label: "整理笔记",
            displayName: "整理笔记",
            model: "gpt-5.5",
            modelProvider: "openai",
            lastMessagePreview: "已经按日期整理好了。",
            updatedAt: now,
          },
        ],
      },
    },
  };
}

async function assertMetreClean(page) {
  const isMetre = await page.evaluate(
    () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
  );
  if (!isMetre) {
    throw new Error("data-laolao-mode left Metre before the screenshot");
  }
  for (const label of PINKIE_MODE_LABELS) {
    const found = page.getByText(label, { exact: true });
    for (let i = 0; i < (await found.count()); i += 1) {
      if (await found.nth(i).isVisible()) {
        throw new Error(`Pinkie mode label "${label}" is visible in Metre mode`);
      }
    }
  }
}

// Box of the first visible element matching sel (optionally with exact text),
// or null. For the textarea, the box is its content box (where the placeholder
// is drawn).
async function boxOf(page, sel, text) {
  return page.evaluate(
    ({ query, exact }) => {
      for (const el of document.querySelectorAll(query)) {
        if (exact && (el.textContent || "").trim() !== exact) {
          continue;
        }
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        if (r.width < 2 || r.height < 2 || s.visibility === "hidden" || s.display === "none") {
          continue;
        }
        const pl = Number.parseFloat(s.paddingLeft) + Number.parseFloat(s.borderLeftWidth);
        const pt = Number.parseFloat(s.paddingTop) + Number.parseFloat(s.borderTopWidth);
        const isField = el.tagName === "TEXTAREA";
        const x = isField ? r.left + pl : r.left;
        const y = isField ? r.top + pt : r.top;
        const w = isField ? Math.min(r.width - pl, 240) : r.width;
        const h = isField ? Math.min(r.height - pt, 24) : r.height;
        if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) {
          continue;
        }
        return {
          x: Math.max(0, Math.floor(x)),
          y: Math.max(0, Math.floor(y)),
          width: Math.ceil(w),
          height: Math.ceil(h),
          placeholder: isField ? el.getAttribute("placeholder") : null,
          value: isField ? el.value : null,
        };
      }
      return null;
    },
    { query: sel, exact: text },
  );
}

async function pixelContrast(page, scratch, box) {
  const png = await page.screenshot({
    clip: { x: box.x, y: box.y, width: box.width, height: box.height },
    animations: "disabled",
  });
  return scratch.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    const counts = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    let bg = 0;
    let top = -1;
    for (const [key, n] of counts) {
      if (n > top) {
        top = n;
        bg = key;
      }
    }
    const ch = (v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const lum = (k) =>
      0.2126 * ch((k >> 16) & 255) + 0.7152 * ch((k >> 8) & 255) + 0.0722 * ch(k & 255);
    const lb = lum(bg);
    let best = 1;
    let ink = bg;
    for (const key of counts.keys()) {
      const l = lum(key);
      const r = (Math.max(l, lb) + 0.05) / (Math.min(l, lb) + 0.05);
      if (r > best) {
        best = r;
        ink = key;
      }
    }
    const hex = (k) => `#${k.toString(16).padStart(6, "0")}`;
    return { bg: hex(bg), ink: hex(ink), ratio: Math.round(best * 100) / 100 };
  }, png.toString("base64"));
}

async function measureAll({ page, tag, targets }) {
  // lib.mjs waits for #laolao-splash to hide *after* setup; measure after it.
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page.locator(".agent-chat__input textarea").first().waitFor({ timeout: 30_000 });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  const scratch = await page.context().newPage();
  const failures = [];
  try {
    for (const t of targets) {
      if (t.waitFor) {
        await page
          .waitForFunction(t.waitFor, null, { timeout: t.required ? 15_000 : 3_000 })
          .catch(() => {});
      }
      const box = await boxOf(page, t.sel, t.text);
      if (!box) {
        console.log(`[muted-contrast] ${tag} ${t.name}: not shown`);
        if (t.required) {
          failures.push(`${t.name} not found`);
        }
        continue;
      }
      if (box.placeholder !== null) {
        if (box.value) {
          failures.push(`${t.name}: textarea not empty`);
          continue;
        }
        if (t.placeholder && box.placeholder !== t.placeholder) {
          failures.push(`${t.name}: placeholder "${box.placeholder}", expected "${t.placeholder}"`);
        }
      }
      const m = await pixelContrast(page, scratch, box);
      console.log(
        `[muted-contrast] ${tag} ${t.name}: ${m.ink} on ${m.bg} = ${m.ratio}:1 ${JSON.stringify(box)}`,
      );
      if (m.ratio < MIN) {
        failures.push(`${t.name} ${m.ratio}:1 (${m.ink} on ${m.bg}) < ${MIN}`);
      }
    }
  } finally {
    await scratch.close();
  }
  if (failures.length) {
    throw new Error(`${tag}: ${failures.join("; ")}`);
  }
}

const hasText = (sel, text) =>
  `[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.textContent.trim() === ${JSON.stringify(text)})`;

// Pinkie skin, project mode.
const pinkieKey = "agent:project:main";
await captureShots({
  name: "muted-contrast",
  route: "chat",
  scenario: scenarioFor(pinkieKey, "project"),
  async setup({ page, width, theme }) {
    await measureAll({
      page,
      tag: `pinkie ${width}-${theme}`,
      targets: [
        {
          name: "placeholder",
          sel: ".agent-chat__input textarea",
          placeholder: "这次要碧琪做什么？",
          required: true,
        },
        { name: "sidebar time", sel: "aside.sidebar .pinkie-session-time", required: false },
      ],
    });
  },
});

// Metre skin.
const metreKey = "agent:metre:main";
await captureShots({
  name: "muted-contrast-metre",
  route: "chat",
  scenario: scenarioFor(metreKey, "metre"),
  async setup({ page, width, theme }) {
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ timeout: 30_000 });
    await page.evaluate((board) => window[board]?.close?.(), "__pinkieMetreBoard");
    await measureAll({
      page,
      tag: `metre ${width}-${theme}`,
      targets: [
        {
          name: "placeholder",
          sel: ".agent-chat__input textarea",
          placeholder: "要做什么？",
          required: true,
        },
        {
          name: "Rest",
          sel: ".agent-chat__input .pk-stash__btn",
          text: "Rest",
          required: true,
          waitFor: hasText(".agent-chat__input .pk-stash__btn", "Rest"),
        },
        {
          name: "刚刚",
          sel: "aside.sidebar .pinkie-session-time",
          text: "刚刚",
          required: width >= 1000,
          waitFor: hasText("aside.sidebar .pinkie-session-time", "刚刚"),
        },
      ],
    });
    await assertMetreClean(page);
  },
});
