/**
 * K6-24 port of ui/injections/laolao-composer-shot.js — the composer tray's
 * "Screenshot" tile: captures one frame via the browser's own screen/window
 * picker and hands it to the native photo-attach input, the same path a
 * user-picked file already takes.
 *
 * Ported to a typed, dependency-injected module: the host supplies the
 * native attach target, the user-notice surface and platform detection
 * explicitly. Nothing here reaches for ambient globals, watches the DOM on
 * its own, or runs anything at import time — the host calls `runScreenshot`
 * when its own tray tile is clicked.
 */

/** Host-supplied integration points for the screenshot flow. */
export interface ScreenshotHost {
  /** The native file input the attach pipeline already listens on, or null when
   * attaching isn't currently possible (e.g. send is disabled). */
  getAttachTarget(): HTMLInputElement | null;
  /** Whether the initiating composer still owns this capture. */
  ownsDraft(): boolean;
  /** Surfaces a short, user-facing notice (failure/guidance text). Never called on cancel. */
  notice(message: string): void;
  /** True on macOS, where System Settings exposes a "Screen Recording" toggle to point users at. */
  isMac(): boolean;
}

/** Whether a screenshot can be captured and delivered right now. */
export function canCaptureScreenshot(host: ScreenshotHost): boolean {
  return (
    Boolean(navigator.mediaDevices?.getDisplayMedia) && host.getAttachTarget()?.disabled === false
  );
}

const FRAME_WAIT_MS = 3000;

// toBlob can resolve with nothing in some headless WebKit builds; fall back to decoding the
// same PNG out of toDataURL, same recovery path as the dataviz chart export. Only when both
// fail do we treat the capture as lost.
function pngFromCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
  const viaDataUrl = (): Blob => {
    const url = canvas.toDataURL("image/png");
    const comma = url.indexOf(",");
    if (!url.startsWith("data:image/png") || comma < 0 || comma === url.length - 1) {
      throw new Error("toDataURL produced no PNG payload");
    }
    const binary = atob(url.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: "image/png" });
  };
  return new Promise((resolve, reject) => {
    const fallback = () => {
      try {
        resolve(viaDataUrl());
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    try {
      canvas.toBlob((blob) => (blob && blob.size ? resolve(blob) : fallback()), "image/png");
    } catch {
      fallback();
    }
  });
}

// Playback start and the first frame together get at most FRAME_WAIT_MS: a stream with no
// real video (a 0x0 canvas, an empty stream, audio-only) can leave play() unresolved
// indefinitely. The 'loadeddata' listener is attached before play() runs, so it can't miss
// an early frame; a stream that already has data (readyState >= 2) resolves immediately.
async function waitForFirstFrame(video: HTMLVideoElement): Promise<void> {
  let timer = 0;
  try {
    await new Promise<void>((done, fail) => {
      timer = window.setTimeout(() => fail(new Error("no frame in time")), FRAME_WAIT_MS);
      video.addEventListener("loadeddata", () => done(), { once: true });
      video.play().then(() => {
        if (video.readyState >= 2) {
          done();
        }
      }, fail);
    });
  } finally {
    window.clearTimeout(timer);
  }
}

async function captureFramePng(ownsDraft: () => boolean): Promise<Blob | null> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  let canvas: HTMLCanvasElement;
  try {
    if (!ownsDraft()) {
      return null;
    }
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await waitForFirstFrame(video);
    if (!ownsDraft()) {
      return null;
    }
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error("no picture");
    }
    canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("no canvas context");
    }
    context.drawImage(video, 0, 0);
  } finally {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
  // The selected frame is copied. Release the shared display before asynchronous
  // PNG encoding; a stalled callback must never leave a screen stream running.
  return pngFromCanvas(canvas);
}

function screenshotFileName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `截图 ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}.png`;
}

function deliverToAttachTarget(target: HTMLInputElement, blob: Blob, now: Date): void {
  const files = new DataTransfer();
  files.items.add(new File([blob], screenshotFileName(now), { type: "image/png" }));
  target.files = files.files;
  target.dispatchEvent(new Event("change", { bubbles: true }));
}

function deniedNotice(isMac: boolean): string {
  return isMac
    ? "没截到图：如果没弹出选择框，请到「系统设置 → 隐私与安全性 → 屏幕录制」里允许，然后再试；也可以用系统截图后粘贴进来"
    : "没截到图：浏览器没允许共享屏幕，可以再试一次，或者用系统截图后粘贴进来";
}

const GENERIC_FAILURE_NOTICE = "没截到图：没抓到画面，可以再试一次，或者用系统截图后粘贴进来";

/**
 * Runs the screenshot flow once: opens the browser's screen/window picker, grabs one
 * frame, and delivers it to the host's attach target. Always stops the capture stream.
 * A user-cancelled picker stays silent; any other failure surfaces a notice via
 * `host.notice`, with macOS failures pointed at the Screen Recording privacy toggle.
 */
export async function runScreenshot(host: ScreenshotHost, now: Date = new Date()): Promise<void> {
  try {
    if (!host.ownsDraft()) {
      return;
    }
    const blob = await captureFramePng(() => host.ownsDraft());
    if (!blob || !host.ownsDraft()) {
      return;
    }
    const target = host.getAttachTarget();
    if (!target || target.disabled) {
      throw new Error("attach target unavailable");
    }
    deliverToAttachTarget(target, blob, now);
  } catch (error) {
    const name = error instanceof DOMException ? error.name : undefined;
    if (name === "AbortError" || !host.ownsDraft()) {
      return;
    }
    host.notice(name === "NotAllowedError" ? deniedNotice(host.isMac()) : GENERIC_FAILURE_NOTICE);
  }
}

/** Builds the screenshot tile's icon: four viewfinder corners around a small frame,
 * matching the tray's own icon line weight. Pure DOM construction — the host appends
 * it and applies its own classes/sizing. */
export function createScreenshotIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg") as SVGSVGElement;
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const corners = document.createElementNS(ns, "path");
  corners.setAttribute(
    "d",
    "M4 8.5V5.5A1.5 1.5 0 0 1 5.5 4h3M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3M20 15.5v3a1.5 1.5 0 0 1-1.5 1.5h-3M8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3",
  );
  const frame = document.createElementNS(ns, "rect");
  frame.setAttribute("x", "8.5");
  frame.setAttribute("y", "9");
  frame.setAttribute("width", "7");
  frame.setAttribute("height", "6");
  frame.setAttribute("rx", "1");
  svg.append(corners, frame);
  return svg;
}
