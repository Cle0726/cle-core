import { nothing, render, type TemplateResult } from "lit";
import type { ChildPart } from "lit";
import { AsyncDirective, directive } from "lit/async-directive.js";

type Content = {
  template: TemplateResult;
  busy: boolean;
  cancel: () => void;
};

/** The old checkpoint confirmation was a direct body mask, not a nested
 * modal or a top-layer dialog. Keep that paint boundary while letting Lit
 * own the lifetime and updates of the confirmation content. */
class CheckpointPortal extends AsyncDirective {
  private mask?: HTMLDivElement;
  private opener?: HTMLElement;
  private content?: Content;
  private doc?: Document;

  override render(_content: Content | null) {
    return nothing;
  }

  override update(part: ChildPart, [content]: [Content | null]) {
    this.content = content ?? undefined;
    this.doc = part.parentNode.ownerDocument ?? undefined;
    if (!content) {
      this.close();
    } else if (this.isConnected) {
      this.paint();
    }
    return nothing;
  }

  private paint() {
    if (!this.content || !this.doc?.body) {
      return;
    }
    const fresh = !this.mask;
    if (fresh) {
      const mask = this.doc.createElement("div");
      mask.className = "laolao-modal-mask pinkie-ckpt-mask";
      this.opener = this.doc.activeElement as HTMLElement | undefined;
      this.mask = mask;
      mask.addEventListener("pointerdown", (event) => {
        if (event.target === mask) {
          this.cancel();
        }
      });
      mask.addEventListener("modal-cancel", () => this.cancel());
      this.doc.addEventListener("keydown", this.onKey, true);
      this.doc.body.append(mask);
    }
    if (this.mask) {
      render(this.content.template, this.mask);
      if (fresh) {
        this.mask.querySelector<HTMLButtonElement>("[autofocus]")?.focus();
      }
    }
  }

  private cancel = () => {
    if (!this.content?.busy) {
      this.content?.cancel();
    }
  };

  private onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    } else if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      const stops = [
        ...(this.mask?.querySelectorAll<HTMLElement>(
          "input:not([disabled]), button:not([disabled])",
        ) ?? []),
      ];
      if (stops.length) {
        const index = stops.indexOf(this.doc?.activeElement as HTMLElement);
        const next =
          index < 0
            ? event.shiftKey
              ? stops.length - 1
              : 0
            : (index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length;
        stops[next]?.focus();
      }
    }
  };

  private close() {
    const mask = this.mask;
    if (!mask) {
      return;
    }
    const ownedFocus = Boolean(mask.contains(this.doc?.activeElement ?? null));
    this.doc?.removeEventListener("keydown", this.onKey, true);
    render(nothing, mask);
    mask.remove();
    this.mask = undefined;
    if (
      ownedFocus &&
      this.opener?.isConnected &&
      this.opener.getAttribute("aria-disabled") !== "true"
    ) {
      this.opener.focus({ preventScroll: true });
    }
    this.opener = undefined;
  }

  override disconnected() {
    this.close();
  }

  override reconnected() {
    this.paint();
  }
}

export const checkpointPortal = directive(CheckpointPortal);
