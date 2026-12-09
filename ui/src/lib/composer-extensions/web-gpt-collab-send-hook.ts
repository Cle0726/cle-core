export type WebGptBeforeSendResult = "native" | "web-direct" | "blocked" | "cancelled";

export interface WebGptBeforeSendContext {
  sessionKey: string;
  message: string;
  hasAttachments?: boolean;
  isCurrent: () => boolean;
}

export type WebGptBeforeSendHandler = (
  ctx: WebGptBeforeSendContext,
) => Promise<WebGptBeforeSendResult>;

let activeHandler: WebGptBeforeSendHandler | null = null;
let pendingBeforeSend: Promise<WebGptBeforeSendResult> | null = null;

export function registerWebGptBeforeSend(handler: WebGptBeforeSendHandler): () => void {
  activeHandler = handler;
  return () => {
    if (activeHandler === handler) {
      activeHandler = null;
    }
  };
}

export function pendingWebGptBeforeSend(): Promise<WebGptBeforeSendResult> | null {
  return pendingBeforeSend;
}

export function runWebGptBeforeSend(ctx: WebGptBeforeSendContext): Promise<WebGptBeforeSendResult> {
  if (!activeHandler) {
    return Promise.resolve("native");
  }
  let raw: Promise<WebGptBeforeSendResult>;
  try {
    raw = Promise.resolve(activeHandler(ctx));
  } catch (err) {
    raw = Promise.reject(err);
  }
  const run = raw.finally(() => {
    if (pendingBeforeSend === run) {
      pendingBeforeSend = null;
    }
  });
  pendingBeforeSend = run;
  return run;
}
