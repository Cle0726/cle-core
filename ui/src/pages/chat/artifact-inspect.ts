import type { ArtifactHostContext } from "./artifact-dialogs.ts";
import { artifactOutputPreview } from "./artifact-output-preview.ts";

type Result = {
  ok: boolean;
  error?: string;
  reason?: string;
  type: string;
  lang?: string;
  data?: string;
  mime?: string;
  next?: number;
  entries?: string[];
  points?: number[][];
  faces?: number[][];
};

function highlight(host: HTMLElement, code: string, ext: string, signal: AbortSignal) {
  host.textContent = code;
  if (
    !code ||
    code.length > 135000 ||
    ["txt", "text", "log", "srt", "vtt", ""].includes(ext) ||
    typeof Worker === "undefined"
  ) {
    return;
  }
  const worker = new Worker(new URL("./artifact-highlight.worker.ts", import.meta.url), {
    type: "module",
  });
  const timer = window.setTimeout(stop, 3000);
  function stop() {
    window.clearTimeout(timer);
    worker.terminate();
    signal.removeEventListener("abort", stop);
  }
  signal.addEventListener("abort", stop, { once: true });
  worker.addEventListener("error", stop);
  worker.addEventListener("message", ({ data }: { data: Array<[string, string]> }) => {
    stop();
    if (!host.isConnected || signal.aborted || data.map((pair) => pair[1]).join("") !== code) {
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const [cls, token] of data) {
      if (!cls) {
        fragment.append(token);
        continue;
      }
      const part = document.createElement("span");
      part.className = cls;
      part.textContent = token;
      fragment.append(part);
    }
    host.replaceChildren(fragment);
  });
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker，没有 targetOrigin
  worker.postMessage({ code, ext });
}
function model(host: HTMLElement, points: number[][], faces: number[][], signal: AbortSignal) {
  if (!points.length || !faces.length || points.length > 30000 || faces.length > 15000) {
    throw new Error("模型太大或没有可见的面");
  }
  const canvas = document.createElement("canvas");
  canvas.className = "pinkie-model";
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "三维模型，拖动或用方向键旋转");
  const pen = canvas.getContext("2d")!;
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  const scale = Math.max(...max.map((v, i) => v - min[i])) || 1;
  const vertices = points.map((p) => p.map((v, i) => (v - (max[i] + min[i]) / 2) / scale));
  let yaw = 0.5,
    pitch = -0.4,
    frame = 0;
  const draw = () => {
    frame = 0;
    const w = (canvas.width = canvas.clientWidth),
      h = (canvas.height = canvas.clientHeight);
    const r = Math.min(w, h) * 0.65;
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      u = Math.cos(pitch),
      v = Math.sin(pitch);
    const projected = vertices.map(([x, y, z]) => {
      const depth = z * c - x * s;
      return [w / 2 + r * (x * c + z * s), h / 2 - r * (y * u - depth * v), depth * u + y * v];
    });
    const depth = ([first, second, third]: number[]) =>
      projected[first][2] + projected[second][2] + projected[third][2];
    faces.sort((a, b) => depth(a) - depth(b));
    pen.strokeStyle = getComputedStyle(canvas).color;
    for (const face of faces) {
      const [from, over, to] = face.map((i) => projected[i]);
      pen.beginPath();
      pen.moveTo(from[0], from[1]);
      pen.lineTo(over[0], over[1]);
      pen.lineTo(to[0], to[1]);
      pen.closePath();
      pen.fillStyle = pen.strokeStyle;
      pen.globalAlpha = 0.23;
      pen.fill();
      pen.globalAlpha = 0.77;
      pen.stroke();
    }
  };
  function schedule() {
    if (!frame) {
      frame = requestAnimationFrame(draw);
    }
  }
  canvas.addEventListener("pointerdown", (e) => canvas.setPointerCapture(e.pointerId));
  canvas.addEventListener("pointermove", (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) {
      yaw += e.movementX * 0.012;
      pitch += e.movementY * 0.012;
      schedule();
    }
  });
  canvas.addEventListener("keydown", (e) => {
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      yaw += e.key === "ArrowRight" ? 0.15 : e.key === "ArrowLeft" ? -0.15 : 0;
      pitch += e.key === "ArrowUp" ? 0.15 : e.key === "ArrowDown" ? -0.15 : 0;
      schedule();
    }
  });
  host.append(canvas);
  const resize = new ResizeObserver(schedule);
  resize.observe(canvas);
  signal.addEventListener(
    "abort",
    () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    },
    { once: true },
  );
}
export function zoomImage(host: HTMLElement, image: HTMLImageElement) {
  let zoom = 1;
  const tools = document.createElement("div");
  tools.className = "pinkie-photo-zoom";
  for (const [label, delta] of [
    ["缩小", -0.25],
    ["原始比例", 0],
    ["放大", 0.25],
  ] as const) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.textContent = delta < 0 ? "−" : delta > 0 ? "+" : "100%";
    btn.addEventListener("click", () => {
      zoom = delta ? Math.max(0.25, Math.min(5, zoom + delta)) : 1;
      image.style.width = zoom * 100 + "%";
      image.style.maxWidth = "none";
      image.style.maxHeight = "none";
      image.style.flex = "none";
      host.style.justifyContent = "safe center";
      tools.children[1].textContent = Math.round(zoom * 100) + "%";
    });
    tools.append(btn);
  }
  host.append(tools);
}
export function mediaTools(root: HTMLElement, signal: AbortSignal) {
  const media = root.querySelector<HTMLMediaElement>("audio,video");
  if (!media) {
    return;
  }
  const speed = document.createElement("select");
  speed.setAttribute("aria-label", "播放速度");
  for (const rate of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
    speed.add(new Option(rate + "×", String(rate), rate === 1, rate === 1));
  }
  speed.addEventListener("change", () => {
    media.playbackRate = Number(speed.value);
  });
  root.append(speed);
  if (!(media instanceof HTMLVideoElement)) {
    return;
  }
  const label = document.createElement("label");
  label.textContent = "载入字幕";
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".vtt,.srt";
  file.addEventListener("change", async () => {
    file.setCustomValidity("");
    const selected = file.files?.[0];
    if (!selected) {
      return;
    }
    if (selected.size > 512 * 1024) {
      file.setCustomValidity("字幕文件超过 512 KB");
      file.reportValidity();
      return;
    }
    const raw = await selected.text();
    if (signal.aborted) {
      return;
    }
    const vtt = raw.startsWith("WEBVTT")
      ? raw
      : "WEBVTT\n\n" + raw.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, "$1.$2");
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = selected.name;
    track.default = true;
    const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    track.src = url;
    media.querySelector("track")?.remove();
    media.append(track);
    track.track.mode = "showing";
    signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
  });
  label.append(file);
  root.append(label);
}

export async function inspectWork(
  ctx: ArtifactHostContext,
  host: HTMLElement,
  item: { id: string; title: string; path: string },
  v: number | undefined,
  signal: AbortSignal,
  fallback: (why: string) => void,
) {
  const read = async (entry?: string, offset?: number) =>
    ctx.rpcOk(
      "pinkie.artifacts.inspect",
      { id: item.id, v, entry, offset },
      22000,
    ) as unknown as Promise<Result>;
  let serial = 0;
  async function show(entry?: string, offset = 0) {
    const index = ++serial;
    try {
      const result = await read(entry, offset);
      if (signal.aborted || !host.isConnected || index !== serial) {
        return;
      }
      host.replaceChildren();
      const root = ctx.el("article", "pinkie-inspected");
      host.append(root);
      if (entry) {
        root.append(ctx.button("返回目录", "pinkie-art-btn", () => void show(), "返回目录"));
      }
      const data = result.data ?? "";
      const mime = result.mime ?? "";
      switch (result.type) {
        case "directory":
          for (const name of result.entries ?? []) {
            const action = ctx.button(name, "pinkie-tab-choice", () => void show(name), name);
            action.title = name;
            root.append(action);
          }
          break;
        case "mesh":
          model(root, result.points ?? [], result.faces ?? [], signal);
          break;
        case "diagram": {
          const frame = ctx.el("iframe", "pinkie-art-frame");
          frame.title = item.title;
          frame.setAttribute("sandbox", "allow-scripts");
          frame.referrerPolicy = "no-referrer";
          const asset = new URL("/laolao-vendor-mermaid.js", location.origin);
          // No remote images, fonts, links or plugin resources in a diagram.
          frame.srcdoc =
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' " +
            asset.origin +
            '"><div id="diagram">正在绘图…</div><script src="' +
            asset.href +
            '"></script><script>const box=document.getElementById("diagram");(async()=>{try{mermaid.initialize({startOnLoad:false,securityLevel:"strict",maxEdges:300});box.innerHTML=(await mermaid.render("work",' +
            JSON.stringify(data).replaceAll("<", "\\u003c") +
            ')).svg; parent.postMessage({diagram:true},"*")}catch{parent.postMessage({diagram:false},"*")}})()</script>';
          await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => done(false), 6000);
            function done(ok: boolean) {
              window.clearTimeout(timer);
              window.removeEventListener("message", message);
              signal.removeEventListener("abort", abort);
              if (ok) {
                resolve();
              } else {
                reject(new Error("绘图超时或图表语法有误。"));
              }
            }
            function message(event: MessageEvent) {
              if (
                event.source === frame.contentWindow &&
                event.origin === "null" &&
                typeof event.data?.diagram === "boolean"
              ) {
                done(event.data.diagram);
              }
            }
            const abort = () => done(false);
            signal.addEventListener("abort", abort, { once: true });
            window.addEventListener("message", message);
            root.append(frame);
          });
          break;
        }
        case "binary": {
          if (/^image\/(?:png|jpeg|gif|webp|bmp|avif|heic|heif|tiff|x-icon)$/.test(mime)) {
            const img = ctx.el("img", "pinkie-art-view__img");
            img.alt = item.title;
            img.src = "data:" + mime + ";base64," + data;
            img.addEventListener("error", () =>
              fallback("当前系统没有对应的图片解码器，或图片已损坏。"),
            );
            root.append(img);
            zoomImage(root, img);
          } else if (/^font\/(ttf|otf|woff2?)$/.test(mime)) {
            const font = new FontFace(
              "pinkie-preview-" + index,
              "url(data:" + mime + ";base64," + data + ")",
            );
            await font.load();
            if (signal.aborted || index !== serial) {
              return;
            }
            document.fonts.add(font);
            signal.addEventListener("abort", () => document.fonts.delete(font), { once: true });
            const sample = ctx.el(
              "p",
              "",
              "春日花园 · 你好，世界\nAa Bb Cc 0123456789\nThe quick brown fox jumps over the lazy dog.",
            );
            sample.style.font = "32px/1.7 " + font.family;
            sample.style.whiteSpace = "pre-wrap";
            root.append(sample);
          } else {
            const render = artifactOutputPreview(ctx.win)?.render;
            if (!render) {
              throw new Error("预览组件暂时不可用");
            }
            const ext =
              mime === "application/pdf"
                ? "pdf"
                : mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  ? "xlsx"
                  : mime.startsWith("audio/")
                    ? "mp3"
                    : "mp4";
            const body = ctx.el("div", "pinkie-inspected-media");
            root.append(body);
            await render(
              body,
              ext,
              { ok: true, mime, data, encoding: "base64" },
              item.title,
              signal,
            );
            if (body.querySelector<HTMLMediaElement>("video,audio")?.error) {
              throw new Error("系统无法解码这份媒体。");
            }
            mediaTools(body.querySelector<HTMLElement>(".pinkie-doc-preview") ?? body, signal);
            body
              .querySelector("audio,video")
              ?.addEventListener("error", () => fallback("系统无法解码这份媒体。"), {
                once: true,
                signal,
              });
          }
          break;
        }
        case "text": {
          const pre = ctx.el("pre", "pinkie-art-view__text");
          root.append(pre);
          highlight(pre, data, result.lang ?? "", signal);
          if (offset) {
            root.append(ctx.button("开头", "pinkie-art-btn", () => void show(entry), "开头"));
          }
          if (result.next) {
            root.append(
              ctx.button("下一段", "pinkie-art-btn", () => void show(entry, result.next), "下一段"),
            );
          }
          if (!data) {
            throw new Error("没有可显示的内容");
          }
          break;
        }
        default:
          fallback(result.reason || "暂时无法读取这种文件。");
      }
    } catch (error) {
      if (signal.aborted || index !== serial) {
        return;
      }
      if (entry) {
        host.replaceChildren(
          ctx.el("p", "", "这个条目无法预览。"),
          ctx.button("返回目录", "pinkie-art-btn", () => void show(), "返回目录"),
        );
      } else {
        fallback(error instanceof Error ? error.message : "文件损坏或格式不受支持。");
      }
    }
  }
  await show();
}
