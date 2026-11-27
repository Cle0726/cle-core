// Control UI display-side wrapper around the shared inbound metadata stripper.
import { stripInboundMetadata } from "../../../../src/auto-reply/reply/strip-inbound-meta.js";

const MEDIA_WITHOUT_CAPTION = /^\s*\[User sent media without caption\]\s*$/;

// The gateway's placeholder for a caption-less upload is transcript bookkeeping,
// not something the user typed; the attachment itself is what the thread shows.
export function stripInboundDisplayText(text: string): string {
  if (MEDIA_WITHOUT_CAPTION.test(text)) {
    return "";
  }
  return stripInboundMetadata(text);
}
