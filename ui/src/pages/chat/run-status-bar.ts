import { html, noChange, nothing } from "lit";
import { AsyncDirective, directive } from "lit/async-directive.js";
import type { ChildPart, ElementPart } from "lit/directive.js";
import { watchNativeRunWiden } from "../../lib/composer-extensions/dock.ts";
import type { RunStatusActionId, RunStatusView } from "./run-status-describe.ts";
import { releaseNativeRunStatusDock, syncNativeRunStatusDock } from "./run-status-layout.ts";
import { hasForeignRunStatusPresentation } from "./run-status-legacy.ts";

const STICKERS = new Set(["asking", "done", "oops", "thinking", "working", "writing"]);

// Sticker PNGs only ship inside super-pinkie's injection bundle; a bare
// cle-core checkout (or any host missing the asset) has no such file. Hide
// the <img> on load failure instead of leaving the browser's broken-image
// box in its place — the text label already carries the status.
function hideOnError(event: Event) {
  (event.currentTarget as HTMLImageElement).style.display = "none";
}

type Disclosure = { section: HTMLElement; close: (restoreFocus?: boolean) => void };
const disclosures = new WeakMap<Document, Disclosure>();

function toggleDisclosure(dot: HTMLButtonElement) {
  const section = dot.closest<HTMLElement>(".pinkie-run-native");
  if (!section) {
    return;
  }
  const doc = section.ownerDocument;
  const previous = disclosures.get(doc);
  if (previous?.section === section) {
    previous.close();
    return;
  }
  // Only one narrow disclosure per document, even with two live chat panes.
  previous?.close();
  section.classList.add("is-open");
  dot.setAttribute("aria-expanded", "true");
  const close = (restoreFocus = false, notifyDock = true) => {
    stopWatchingWiden();
    doc.removeEventListener("keydown", onKey);
    if (disclosures.get(doc)?.section === section) {
      disclosures.delete(doc);
    }
    section.classList.remove("is-open");
    dot.setAttribute("aria-expanded", "false");
    if (notifyDock) {
      syncNativeRunStatusDock(section);
    }
    if (restoreFocus && dot.isConnected) {
      dot.focus();
    }
  };
  const onKey = (event: KeyboardEvent) => {
    if (!section.isConnected) {
      close();
      return;
    }
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229
    ) {
      return;
    }
    // Legacy closes even after focus moves to body. Do not take focus back
    // from an unrelated focused control or consume its Escape key.
    const active = doc.activeElement;
    const ownsFocus =
      !active || active === doc.body || active === doc.documentElement || section.contains(active);
    close(ownsFocus);
    if (ownsFocus) {
      event.preventDefault();
    }
  };
  const stopWatchingWiden = watchNativeRunWiden(section, () => close(false, false));
  disclosures.set(doc, { section, close });
  doc.addEventListener("keydown", onKey);
  syncNativeRunStatusDock(section);
}

// Lit controls the bar's lifetime, including replacement and hidden views.
// Repeated status updates don't add new document listeners.
class RunStatusDisclosure extends AsyncDirective {
  private section?: HTMLElement;

  override render() {
    return noChange;
  }

  override update(part: ElementPart) {
    this.section = part.element as HTMLElement;
    return noChange;
  }

  override disconnected() {
    const section = this.section;
    if (section) {
      releaseNativeRunStatusDock(section);
      const disclosure = disclosures.get(section.ownerDocument);
      if (disclosure?.section === section) {
        disclosure.close();
      }
    }
  }
}

const runStatusDisclosure = directive(RunStatusDisclosure);

// Even a zero-height grid item leaves the composer a redundant row gap.
// Only own the private wrapper's hidden attribute while the real retained
// presentation is active. A separate caller's hidden state is not ours.
class RunStatusWrapper extends AsyncDirective {
  private wrapper?: HTMLElement;
  private hiddenByUs = false;
  private hideRequested = false;

  override render(content: unknown, _hide: boolean) {
    return content;
  }

  override update(part: ChildPart, [content, hide]: [unknown, boolean]) {
    const parent = part.parentNode;
    const wrapper =
      parent instanceof HTMLElement &&
      parent.classList.contains("pinkie-run-native-container") &&
      parent.parentElement?.classList.contains("agent-chat__composer-shell")
        ? parent
        : undefined;
    if (wrapper !== this.wrapper) {
      this.restore();
      this.wrapper = wrapper;
    }
    this.hideRequested = hide;
    this.syncHidden();
    return content;
  }

  private syncHidden() {
    if (!this.hideRequested) {
      this.restore();
    } else if (this.wrapper && !this.wrapper.hidden) {
      this.wrapper.hidden = true;
      this.hiddenByUs = true;
    }
  }

  private restore() {
    if (this.wrapper && this.hiddenByUs) {
      this.wrapper.hidden = false;
    }
    this.hiddenByUs = false;
  }

  override disconnected() {
    this.restore();
  }

  override reconnected() {
    this.syncHidden();
  }
}

const runStatusWrapper = directive(RunStatusWrapper);

export function renderRunStatusBar(view: RunStatusView, onAction: (id: RunStatusActionId) => void) {
  if (!view.visible) {
    return nothing;
  }
  const metre = globalThis.document?.documentElement.getAttribute("data-laolao-mode") === "metre";
  if (!metre || hasForeignRunStatusPresentation()) {
    // Only Metre keeps the floating run-status bar (for its pixel cat and
    // memory chip). Normal chat modes already show live steps inside the
    // process card and keep Stop on the composer; hide the empty wrapper too.
    return runStatusWrapper(nothing, true);
  }
  const src = `/laolao-pinkie-status-${STICKERS.has(view.sticker) ? view.sticker : "thinking"}.png`;
  return runStatusWrapper(
    html`
      <section
        class="pk-run pinkie-run-native is-shown"
        data-tone=${view.tone}
        aria-label="运行进度"
        ${runStatusDisclosure()}
      >
        <div class="pinkie-run-native__details">
          <button
            class="pk-run__dot"
            type="button"
            aria-label="看看在做什么"
            aria-expanded="false"
            @click=${(event: MouseEvent) =>
              toggleDisclosure(event.currentTarget as HTMLButtonElement)}
          >
            <img
              class="pk-run__dot-face"
              src=${src}
              alt=""
              decoding="async"
              @error=${hideOnError}
            />
          </button>
          <div class="pk-run__body">
            <img class="pk-run__face" src=${src} alt="" decoding="async" @error=${hideOnError} />
            <span class="pk-run__text" role="status" aria-live="polite" title=${view.text}
              >${view.text}</span
            >
            <span class="pk-run__meta" ?hidden=${!view.meta}>${view.meta}</span>
            <span class="pk-run__actions"
              >${view.actions.map(
                (action) =>
                  html`<button
                    class="pk-run__btn"
                    type="button"
                    data-act=${action.id}
                    @click=${() => onAction(action.id)}
                  >
                    ${action.label}
                  </button>`,
              )}</span
            >
          </div>
        </div>
      </section>
    `,
    false,
  );
}
