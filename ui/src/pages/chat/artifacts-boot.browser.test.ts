import { expect, it, vi } from "vitest";
import { installDomWatch } from "../../lib/dom-watch/dom-watch-boot.ts";
import {
  createOutputPreview,
  type OutputPreviewApi,
} from "../../lib/output-preview/output-preview.ts";
import {
  installMaterialPreview,
  type MaterialPreviewBootHandle,
} from "../config/material-preview-boot.ts";
import { installArtifacts } from "./artifacts-boot.ts";

// Deflated two-sheet synthetic workbook: first sheet has shared rich text 门 + 店.
const data =
  "UEsDBBQAAAAIAAAAAADQPTYOVQAAAHoAAAAPAAAAeGwvd29ya2Jvb2sueG1ssynPL8pOys/PVqjIzckrtiqyVSotyr" +
  "MqSs1RsrMpzkhNLSmG0gp5ibmptkrP5qx5OnGFkkKRVWaKrVJ+XqqSPqqCJzu6kBSUlOeDFOjDjNKH2WcHAFBLAwQU" +
  "AAAACAAAAAAA3RCxNU0AAACRAAAAGgAAAHhsL19yZWxzL3dvcmtib29rLnhtbC5yZWxzswlKzUksyczPK87ILCi2s0" +
  "HmKnim2CqVlOcrKYQkFqWnltgqlecXZRdnpKaWFOuDKUO9itwcJX0s2vLzUhHa9Cty9NG1GsG06qO6AABQSwMEFAAA" +
  "AAgAAAAAANt+OQwoAAAANgAAABQAAAB4bC9zaGFyZWRTdHJpbmdzLnhtbLMpLi6xsynOtLMpsrMpsXs5fYWNfomdjX" +
  "4RVODprulwAX2QMn2QBgBQSwMEFAAAAAgAAAAAACthCpZbAAAAgAAAABgAAAB4bC93b3Jrc2hlZXRzL3NoZWV0Mi54" +
  "bWyzKc8vyi7OSE0tsbMBUy6JJYl2NkX55QpFtkrGSnY2ySCGo7GSQomtUrGSnU2ZnYGNfpmdjX4yVM4ZpCrNLjjUV8" +
  "NQx0jTRj8NpMgYrki/KL/czkYfyXR9hKUAUEsDBBQAAAAIAAAAAAC4FIfYVAAAAGoAAAAYAAAAeGwvd29ya3NoZWV0" +
  "cy9zaGVldDEueG1ssynPL8ouzkhNLbGzAVMuiSWJdjZF+eV2NskKJbZKmXk5mXmpwSVFSnY2mcV2NiV2z9esebKr5+" +
  "meBS8WrrDRL7Gz0QeJ6yfb2eiDtekjmaOPMB4AUEsBAgAAFAAAAAgAAAAAANA9Ng5VAAAAegAAAA8AAAAAAAAAAAAA" +
  "AAAAAAAAAHhsL3dvcmtib29rLnhtbFBLAQIAABQAAAAIAAAAAADdELE1TQAAAJEAAAAaAAAAAAAAAAAAAAAAAIIAAA" +
  "B4bC9fcmVscy93b3JrYm9vay54bWwucmVsc1BLAQIAABQAAAAIAAAAAADbfjkMKAAAADYAAAAUAAAAAAAAAAAAAAAA" +
  "AAcBAAB4bC9zaGFyZWRTdHJpbmdzLnhtbFBLAQIAABQAAAAIAAAAAAArYQqWWwAAAIAAAAAYAAAAAAAAAAAAAAAAAG" +
  "EBAAB4bC93b3Jrc2hlZXRzL3NoZWV0Mi54bWxQSwECAAAUAAAACAAAAAAAuBSH2FQAAABqAAAAGAAAAAAAAAAAAAAA" +
  "AADyAQAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1sUEsFBgAAAAAFAAUAUwEAAHwCAAAAAA==";

it("backfills a native delivery cover from recorded XLSX bytes and removes only its obsolete metadata", async () => {
  const priorUrl = window.location.href;
  const target = window as Window & { Pinkie?: { outputPreview?: OutputPreviewApi } };
  const priorPinkie = target.Pinkie;
  const sessionKey = "agent:main:synthetic-artifact-cover";
  const url = new URL(priorUrl);
  url.searchParams.set("session", sessionKey);
  history.replaceState(history.state, "", url);
  const pane = document.createElement("openclaw-chat-pane");
  pane.setAttribute("active", "");
  Object.assign(pane, { state: { sessionKey, chatMessages: [] } });
  pane.innerHTML =
    '<div class="chat-thread-inner"><div class="chat-group user"><time datetime="2026-01-01T00:00:00Z"></time></div><div class="chat-group assistant"><div class="laolao-delivery-card" data-laolao-material-path="/synthetic/report.xlsx"><span class="laolao-delivery-card__meta"></span><button>打开文件</button></div></div></div>';
  document.body.append(pane);
  target.Pinkie = { outputPreview: createOutputPreview(target) };
  expect(installDomWatch(target)).toBe(true);
  let material: MaterialPreviewBootHandle | null = null;
  let size = atob(data).length;
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === "pinkie.artifacts.list") {
      return {
        ok: true,
        items: [
          {
            id: "xlsx",
            title: "报告.xlsx",
            path: "/synthetic/report.xlsx",
            kind: "document",
            exists: true,
            total: 1,
            version: 1,
            sessionKey,
            versions: [
              { v: 1, size, ts: Date.parse("2026-01-01T00:00:01Z"), sessionKey, snapshot: true },
            ],
          },
        ],
      };
    }
    if (method === "pinkie.artifacts.read") {
      expect(params).toEqual({ id: "xlsx", v: 1 });
      return { ok: true, v: 1, encoding: "base64", data, size };
    }
    throw new Error("unexpected synthetic request");
  });
  const boot = installArtifacts({ request, pollIntervalMs: 60_000 });
  try {
    expect(boot).not.toBeNull();
    const card = pane.querySelector(".laolao-delivery-card")!;
    const meta = card.querySelector(".laolao-delivery-card__meta")!;
    await vi.waitFor(() =>
      expect(card.querySelector(".pinkie-cover")?.textContent).toContain("门店"),
    );
    expect(meta.textContent).toContain("2 张工作表");
    expect(pane.querySelectorAll(".pinkie-cover")).toHaveLength(1);
    expect(pane.querySelector(".pinkie-file-cards")).toBeNull();
    expect(
      request.mock.calls.filter(([method]) => method === "pinkie.artifacts.read"),
    ).toHaveLength(1);

    // Install a late material owner after the first recorded cover. Its real
    // decorator replaces all children of the delivery host. The actual
    // artifact observer must restore the cover, without a manual refresh.
    const oldCover = card.querySelector(".pinkie-cover")!;
    material = installMaterialPreview();
    expect(material).not.toBeNull();
    await vi.waitFor(() => expect(oldCover.isConnected).toBe(false));
    await vi.waitFor(
      () => expect(card.querySelector(".pinkie-cover")?.textContent).toContain("门店"),
      { timeout: 5000 },
    );
    const hydratedMeta = card.querySelector(".laolao-delivery-card__meta")!;
    expect(hydratedMeta.textContent).toContain("表格 · 请在碧琪中打开");
    expect(hydratedMeta.textContent).toContain("2 张工作表");
    expect(pane.querySelectorAll(".pinkie-cover")).toHaveLength(1);
    expect(pane.querySelector(".pinkie-file-cards")).toBeNull();
    const readsAfterHydration = request.mock.calls.filter(
      ([method]) => method === "pinkie.artifacts.read",
    ).length;
    const action = card.querySelector(".laolao-delivery-card__actions button")!;
    expect(action.textContent).toBe("预览");

    size = 0;
    boot!.publicApi.refreshCards();
    await vi.waitFor(() => expect(card.querySelector(".pinkie-cover")).toBeNull());
    expect(hydratedMeta.textContent).toBe("表格 · 请在碧琪中打开");
    expect(card.querySelector(".laolao-delivery-card__actions button")).toBe(action);
    expect(pane.querySelector(".pinkie-file-cards")).toBeNull();
    expect(
      request.mock.calls.filter(([method]) => method === "pinkie.artifacts.read"),
    ).toHaveLength(readsAfterHydration);
  } finally {
    material?.dispose();
    boot?.dispose();
    pane.remove();
    if (priorPinkie) {
      target.Pinkie = priorPinkie;
    } else {
      delete target.Pinkie;
    }
    history.replaceState(history.state, "", priorUrl);
  }
});
