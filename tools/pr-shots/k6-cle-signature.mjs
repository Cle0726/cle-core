// K6 cle-signature (laolao-cle-signature.js): the 「C.le.」 signature geometry now
// comes from the native boot (ui/src/lib/cle-signature/cle-signature-boot.ts).
// One run on chat, 1440 / 820, day / night:
//   k6-cle-signature   window.CleSignature.outline(svg) drawn as a fixed overlay
// Run with:
//   node --import tsx tools/pr-shots/k6-cle-signature.mjs --out shots
//
// Blocked in Pinkie mode: laolao-cle-signature.js (the injection this PR migrates)
// is answered with an empty 200 before navigation, so only the native boot
// publishes the geometry. With the legacy script present the native boot yields.
//
// Each run asserts in the real browser that window.CleSignature is the native,
// non-configurable bridge (same object as Pinkie.cleSignature) with exactly the six
// legacy keys, that a late legacy-style assignment is ignored, and that outline(svg)
// returns four non-empty paths that render with a real bounding box.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-cle-signature\.js(?:\?|$)/;
const KEYS = ["centerline", "outline", "skew", "strokes", "view", "width"];
const OVERLAY_ID = "k6-cle-signature-shot";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "签个名看看。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，这就是 C.le. 的签名。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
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
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "C.le. 的签名",
          updatedAt: now,
        },
      ],
    },
  },
};

let blocked = 0;
let pinkieMode = false;

function fail(label, state) {
  throw new Error(`${label}: ${JSON.stringify(state)}`);
}

await captureShots({
  name: "k6-cle-signature",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page, pinkie }) {
    blocked = 0;
    pinkieMode = pinkie;
    await page.route(BLOCKED, (route) => {
      blocked += 1;
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
  },
  async setup({ page, theme }) {
    await page
      .getByText("好的，这就是 C.le. 的签名。", { exact: true })
      .waitFor({ timeout: 30_000 });
    if (pinkieMode && blocked < 1) {
      fail("laolao-cle-signature.js was never requested", { blocked });
    }
    const state = await page.evaluate(
      ({ keys, overlayId, shotTheme }) => {
        const api = window.CleSignature;
        const desc = Object.getOwnPropertyDescriptor(window, "CleSignature");
        const actualKeys = api ? Object.keys(api).toSorted() : [];
        // A late legacy-style assignment must be ignored (and must not throw).
        let assignThrew = false;
        try {
          window.CleSignature = { view: { w: 0, h: 0 } };
        } catch {
          assignThrew = true;
        }
        const kept = window.CleSignature === api;

        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.id = overlayId;
        svg.setAttribute("viewBox", `0 0 ${api.view.w} ${api.view.h}`);
        svg.setAttribute("aria-hidden", "true");
        Object.assign(svg.style, {
          position: "fixed",
          right: "24px",
          bottom: "120px",
          width: "300px",
          height: "144px",
          zIndex: "2147483647",
          pointerEvents: "none",
          color: shotTheme === "dark" ? "#f4f1ea" : "#1d1b18",
        });
        document.body.append(svg);
        const paths = api.outline(svg);
        const boxes = paths.map((d) => {
          const p = document.createElementNS(NS, "path");
          p.setAttribute("d", d);
          p.setAttribute("fill", "currentColor");
          svg.append(p);
          const b = p.getBBox();
          return { w: b.width, h: b.height };
        });
        return {
          present: Boolean(api),
          configurable: desc?.configurable,
          accessor: typeof desc?.get === "function",
          samePinkie: window.Pinkie?.cleSignature === api,
          keysOk: JSON.stringify(actualKeys) === JSON.stringify(keys),
          actualKeys,
          assignThrew,
          kept,
          count: paths.length,
          allPaths: paths.every((d) => typeof d === "string" && /^M.+Z$/.test(d)),
          boxes,
        };
      },
      { keys: KEYS, overlayId: OVERLAY_ID, shotTheme: theme },
    );
    if (
      !state.present ||
      state.configurable !== false ||
      !state.accessor ||
      !state.samePinkie ||
      !state.keysOk ||
      state.assignThrew ||
      !state.kept ||
      state.count !== 4 ||
      !state.allPaths ||
      !state.boxes.every((b) => b.w > 0 && b.h > 0)
    ) {
      fail("CleSignature is not the native bridge or did not render", state);
    }
  },
});
