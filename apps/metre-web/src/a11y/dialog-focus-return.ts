// Focus shared by the live help and palette views. The app still owns which
// overlay is open and global shortcut priority; neither view adds a listener
// on window or restores focus just because a layout/action removes it.
import { deepActiveElement } from "./keyboard-guard.js";

type DialogHost = HTMLElement & { readonly open: boolean };

export class DialogFocusReturn {
  private anchor: HTMLElement | null = null;
  private generation = 0;

  constructor(private readonly host: DialogHost) {}

  opened(initialFocus: HTMLElement | null, pointerFallback: HTMLElement | null = null): void {
    const doc = this.host.ownerDocument;
    const focused = deepActiveElement(doc);
    this.anchor =
      focused instanceof HTMLElement &&
      focused !== doc.body &&
      focused !== doc.documentElement &&
      !this.host.shadowRoot?.contains(focused)
        ? focused
        : null;

    // Some browsers do not move DOM focus on pointer activation of a button.
    // Only use that explicit opener when there is no meaningful focused control.
    if (
      !this.anchor &&
      pointerFallback?.isConnected &&
      pointerFallback.ownerDocument === doc &&
      pointerFallback !== doc.body &&
      pointerFallback !== doc.documentElement &&
      !this.host.shadowRoot?.contains(pointerFallback)
    ) {
      this.anchor = pointerFallback;
    }

    const generation = ++this.generation;
    queueMicrotask(() => {
      if (generation === this.generation && this.host.isConnected && this.host.open) {
        initialFocus?.focus({ preventScroll: true });
      }
    });
  }

  restoreAfterDismiss(): void {
    const anchor = this.anchor;
    const generation = this.generation;
    queueMicrotask(() => {
      if (
        !anchor?.isConnected ||
        generation !== this.generation ||
        (this.host.isConnected && this.host.open)
      ) {
        return;
      }
      const doc = anchor.ownerDocument;
      const focused = deepActiveElement(doc);
      // The host might deliberately have focused something else while handling
      // close or navigation. Never take focus away from that chosen control.
      if (
        focused &&
        focused !== doc.body &&
        focused !== doc.documentElement &&
        !this.host.shadowRoot?.contains(focused)
      ) {
        return;
      }
      this.anchor = null;
      anchor.focus({ preventScroll: true });
    });
  }
}
