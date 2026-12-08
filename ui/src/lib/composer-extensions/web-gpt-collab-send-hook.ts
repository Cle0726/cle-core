export type WebGptBeforeSendResult = "native" | "web-direct" | "blocked" | "cancelled";

export interface WebGptBeforeSendContext {
  sessionKey: string;
  message: string;
  isCurrent: () => boolean;
}

export type WebGptBeforeSendHandler = (
  ctx: WebGptBeforeSendContext,
) => Promise<WebGptBeforeSendResult>;

let activeHandler: WebGptBeforeSendHandler | null = null;

export function registerWebGptBeforeSend(handler: WebGptBeforeSendHandler): () => void {
  activeHandler = handler;
  return () => {
    if (activeHandler === handler) {
      activeHandler = null;
    }
  };
}

export async function runWebGptBeforeSend(
  ctx: WebGptBeforeSendContext,
): Promise<WebGptBeforeSendResult> {
  if (!activeHandler) {
    return "native";
  }
  return activeHandler(ctx);
}
