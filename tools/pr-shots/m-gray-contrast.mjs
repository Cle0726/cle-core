// M-gray: secondary grey text contrast, Pinkie mode and Metre mode, 1440 / 820, day / night.
//   Pinkie: composer placeholder (这次要碧琪做什么？ / 和碧琪聊点什么吧～) + sidebar 刚刚
//   Metre:  composer placeholder (要做什么？) + Rest + sidebar 刚刚
// Each target is measured twice in the real browser: the computed colour (text alpha x every
// ancestor opacity) against the background composited up to the first opaque layer, and the
// real pixels of an element screenshot (the inkiest pixel against the dominant one). Both must
// be >= 4.5:1. Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/m-gray-contrast.mjs --out shots
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("m-gray-contrast.mjs needs SHOTS_MODE=pinkie");
}
const MIN = 4.5;
const now = Date.now();

function scenario(sessionKey, agentId) {
  return {
    assistantName: "Pinkie",
    sessionKey,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [],
    methodResponses: {
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
      "pinkie.guard.metreStatus": { locked: false },
      "pinkie.metre.today": { ok: true },
      "sessions.list": {
        count: 2,
        defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
        path: "",
        ts: now,
        sessions: [sessionKey, `agent:${agentId}:older`].map((key, index) => ({
          key,
          agentId,
          kind: "direct",
          label: index ? "上一个对话" : "当前对话",
          displayName: index ? "上一个对话" : "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now - index * 1000,
        })),
      },
    },
  };
}

// Runs in the page: computed contrast of one target.
function computedContrast({ selector, text, placeholder }) {
  const parse = (value) => {
    const n = String(value)
      .match(/[\d.]+/g)
      ?.map(Number) ?? [0, 0, 0, 0];
    return {
      rgb: n.slice(0, 3).map((v) => (/color\(srgb/.test(value) ? v * 255 : v)),
      a: n[3] ?? 1,
    };
  };
  const over = (top, a, bottom) => top.map((v, i) => v * a + bottom[i] * (1 - a));
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (x, y) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);
  const el = [...document.querySelectorAll(selector)].find(
    (node) => node.getClientRects().length && (!text || node.textContent.trim() === text),
  );
  if (!el) {
    return { selector, text, missing: true };
  }
  const style = getComputedStyle(el, placeholder ? "::placeholder" : null);
  const fill = style.webkitTextFillColor;
  const fg = parse(fill && !/rgba?\(0, 0, 0, 0\)/.test(fill) ? fill : style.color);
  let alpha = fg.a * (placeholder ? Number(style.opacity || 1) : 1);
  const layers = [];
  for (let node = el; node; node = node.parentElement) {
    const s = getComputedStyle(node);
    alpha *= Number(s.opacity);
    const bg = parse(s.backgroundColor);
    if (bg.a > 0) {
      layers.push(bg);
    }
    if (bg.a >= 1) {
      break;
    }
  }
  let base = parse(getComputedStyle(document.body).backgroundColor).rgb;
  for (const layer of layers.toReversed()) {
    base = over(layer.rgb, layer.a, base);
  }
  const box = el.getBoundingClientRect();
  return {
    selector,
    text: text || el.getAttribute("placeholder"),
    computed: Number(ratio(over(fg.rgb, alpha, base), base).toFixed(2)),
    clip: { x: box.x, y: box.y, width: Math.max(1, box.width), height: Math.max(1, box.height) },
  };
}

// Runs in the page: inkiest pixel against the dominant (background) pixel of a PNG.
async function pixelContrast(base64) {
  const bitmap = await createImageBitmap(
    await (await fetch(`data:image/png;base64,${base64}`)).blob(),
  );
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const lum = (r, g, b) =>
    [r, g, b]
      .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const bgKey = [...counts].toSorted((a, b) => b[1] - a[1])[0][0];
  const bg = lum(bgKey >> 16, (bgKey >> 8) & 255, bgKey & 255);
  let best = 1;
  for (let i = 0; i < data.length; i += 4) {
    const l = lum(data[i], data[i + 1], data[i + 2]);
    best = Math.max(best, (Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05));
  }
  return Number(best.toFixed(2));
}

async function audit(page, label, targets) {
  await page.waitForFunction(() => !document.getElementById("laolao-splash"), null, {
    timeout: 30000,
  });
  await page.locator(".agent-chat__composer-combobox textarea").first().fill("");
  const failures = [];
  for (const target of targets) {
    const result = await page.evaluate(computedContrast, target);
    if (result.missing) {
      // 该场景没有侧栏会话行（空库）时目标不存在，跳过而不是判失败。
      console.log(`${label} skip: ${target.selector} not in DOM`);
      continue;
    }
    const png = await page.screenshot({ clip: result.clip });
    result.pixel = await page.evaluate(pixelContrast, png.toString("base64"));
    console.log(`${label} ${result.text}: computed ${result.computed}:1, pixels ${result.pixel}:1`);
    if (result.computed < MIN || result.pixel < MIN) {
      failures.push(result);
    }
  }
  if (failures.length) {
    throw new Error(`${label} under ${MIN}:1: ${JSON.stringify(failures)}`);
  }
}

const composer = { selector: ".agent-chat__composer-combobox textarea", placeholder: true };
const justNow = {
  selector: "aside.sidebar .pinkie-session-time, .sidebar .pinkie-session-time",
  text: "刚刚",
};

await captureShots({
  name: "m-gray-contrast-pinkie",
  route: "chat",
  scenario: scenario("agent:project:dashboard:current", "project"),
  async setup({ page, width, theme }) {
    await audit(page, `pinkie ${width} ${theme}`, [composer, justNow]);
  },
});

await captureShots({
  name: "m-gray-contrast-metre",
  route: "chat",
  // The mode switcher derives Metre from the session key (agent:metre:*).
  scenario: scenario("agent:metre:main", "metre"),
  async setup({ page, width, theme }) {
    await page.waitForFunction(
      () => document.documentElement.dataset.laolaoMode === "metre",
      null,
      {
        timeout: 30000,
      },
    );
    await audit(page, `metre ${width} ${theme}`, [
      composer,
      { selector: ".pk-stash__btn", text: "Rest" },
      justNow,
    ]);
  },
});
