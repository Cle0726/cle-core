import type { MonacoApi } from "./code-editor.ts";

type AmdRequire = {
  (modules: string[], done: () => void, fail: (reason: unknown) => void): void;
  config(options: { paths: { vs: string } }): void;
};

type LoaderTarget = {
  document: Document;
  monaco?: MonacoApi;
  require?: AmdRequire;
  define?: { amd?: unknown };
  Worker: typeof Worker;
  MonacoEnvironment?: { getWorker: (moduleId: string, label: string) => Worker };
  __pinkieAsset?: (path: string) => string;
};

const vendor = "laolao-vendor-monaco/";
const workerFiles = {
  json: "json.worker-Csf_TLih.js",
  css: "css.worker-BpD9FCKP.js",
  html: "html.worker-CLuInTTy.js",
  ts: "ts.worker-g3pjEjl4.js",
  editor: "editor.worker-_vAIFJDs.js",
} as const;

function workerFile(label: string): string {
  if (label === "json") {
    return workerFiles.json;
  }
  if (["css", "scss", "less"].includes(label)) {
    return workerFiles.css;
  }
  if (["html", "handlebars", "razor"].includes(label)) {
    return workerFiles.html;
  }
  if (["typescript", "javascript"].includes(label)) {
    return workerFiles.ts;
  }
  return workerFiles.editor;
}

const pending = new WeakMap<LoaderTarget, Promise<MonacoApi>>();

function vendorBase(target: LoaderTarget): URL {
  const page = new URL(target.document.baseURI);
  const local = new URL(target["__pinkieAsset"]?.("./" + vendor) ?? "./" + vendor, page);
  if (local.origin !== page.origin || !["http:", "https:", "file:"].includes(local.protocol)) {
    throw new Error("编辑器资源必须来自本地应用。");
  }
  local.search = "";
  local.hash = "";
  if (!local.pathname.endsWith("/")) {
    local.pathname += "/";
  }
  return local;
}

function script(doc: Document, src: URL): Promise<void> {
  return new Promise((resolve, reject) => {
    const node = doc.createElement("script");
    node.src = src.href;
    node.async = false;
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      node.removeEventListener("load", onLoad);
      node.removeEventListener("error", onError);
      if (error) {
        node.remove();
        reject(error);
      } else {
        resolve();
      }
    };
    const timeout = setTimeout(() => finish(new Error("编辑器资源加载超时")), 15000);
    const onLoad = () => finish();
    const onError = () => finish(new Error("编辑器资源加载失败"));
    node.addEventListener("load", onLoad, { once: true });
    node.addEventListener("error", onError, { once: true });
    doc.head.append(node);
  });
}

function scopeAmd(target: LoaderTarget, base: URL) {
  const define = target.define;
  const amd = define?.amd;
  const descriptor = define && Object.getOwnPropertyDescriptor(define, "amd");
  // Local Monaco AMD scripts see define.amd; unrelated UMD vendors do not.
  if (define && amd && !descriptor?.get && descriptor?.configurable !== false) {
    Object.defineProperty(define, "amd", {
      configurable: true,
      get: () => {
        const src = (target.document.currentScript as HTMLScriptElement | null)?.src;
        return src?.startsWith(base.href) ? amd : undefined;
      },
    });
  }
}

async function loadLocal(target: LoaderTarget): Promise<MonacoApi> {
  const base = vendorBase(target);
  if (!target.require?.config) {
    // The Chinese message table is optional, and must precede the AMD loader.
    await script(target.document, new URL("vs/nls/lang/zh-cn.js", base)).catch(() => {});
    await script(target.document, new URL("vs/loader.js", base));
  }
  if (target.monaco) {
    return target.monaco;
  }
  const amd = target.require;
  if (typeof amd !== "function" || typeof amd.config !== "function") {
    throw new Error("编辑器加载器不可用");
  }
  scopeAmd(target, base);
  amd.config({ paths: { vs: new URL("vs", base).href } });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("编辑器初始化超时")), 15000);
    const done = () => {
      clearTimeout(timeout);
      resolve();
    };
    const fail = (reason: unknown) => {
      clearTimeout(timeout);
      reject(reason);
    };
    try {
      amd(["vs/editor/editor.main"], done, fail);
    } catch (error) {
      fail(error);
    }
  });
  if (!target.monaco) {
    throw new Error("编辑器加载失败");
  }
  // editor.main may install its own worker factory pointing at the unbundled vs/assets path.
  // Override it after our local AMD load; existing editor owners still return above.
  target.MonacoEnvironment = {
    getWorker: (_moduleId, label) => {
      const url = new URL("worker-boot.js", base);
      url.searchParams.set("w", workerFile(label));
      return new target.Worker(url.href);
    },
  };
  return target.monaco;
}

/** Lazy, shared per document owner: reuse an existing editor, retry failed local assets. */
export function loadWorkbenchMonaco(
  target: LoaderTarget = window as unknown as LoaderTarget,
): Promise<MonacoApi> {
  if (target.monaco) {
    return Promise.resolve(target.monaco);
  }
  const inFlight = pending.get(target);
  if (inFlight) {
    return inFlight;
  }
  const loading = loadLocal(target).finally(() => {
    pending.delete(target);
  });
  pending.set(target, loading);
  return loading;
}
