import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDialogPolyfill, nextFrame } from "../test-helpers/modal-dialog.ts";
import { CommandPalette } from "./command-palette.ts";

describe("command palette native dialog lifecycle", () => {
  let palette: CommandPalette;
  let container: HTMLElement;
  let restoreDialogPolyfill: () => void;
  let attempts: HTMLDialogElement[];

  function toggle() {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
  }

  function escape(target: Element) {
    return target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  }

  async function settled() {
    await palette.updateComplete;
    await Promise.resolve();
  }

  function otherDialog(shadow = false) {
    const host = document.createElement("div");
    container.append(host);
    const root = shadow ? host.attachShadow({ mode: "open" }) : host;
    const dialog = document.createElement("dialog");
    const button = document.createElement("button");
    dialog.append(button);
    root.append(dialog);
    return { host, dialog, button };
  }

  function whenDialogRenders(callback: (dialog: HTMLDialogElement) => void) {
    let pending = true;
    palette.addController({
      hostUpdated() {
        const dialog = palette.querySelector("dialog");
        if (pending && dialog) {
          pending = false;
          callback(dialog);
        }
      },
    });
  }

  beforeEach(async () => {
    attempts = [];
    restoreDialogPolyfill = installDialogPolyfill();
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
      function (this: HTMLDialogElement) {
        attempts.push(this);
        if (!this.isConnected) {
          throw new DOMException("Dialog is not connected", "InvalidStateError");
        }
        this.open = true;
      },
    );
    container = document.createElement("div");
    document.body.append(container);
    palette = new CommandPalette();
    container.append(palette);
    await settled();
  });

  afterEach(() => {
    container.remove();
    vi.restoreAllMocks();
    restoreDialogPolyfill();
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "keeps IME candidate keys out of the palette (%o)",
    async (ime) => {
      const navigate = vi.fn();
      palette.onNavigate = navigate;
      toggle();
      await settled();
      const input = palette.querySelector("input")!;
      input.focus();
      const selected = input.getAttribute("aria-activedescendant");
      expect(selected).toBeTruthy();
      for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
        const event = new KeyboardEvent("keydown", {
          key,
          ...ime,
          bubbles: true,
          cancelable: true,
        });
        input.dispatchEvent(event);
        if (key === "Escape") {
          palette.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
        }
        await settled();
        expect(navigate).not.toHaveBeenCalled();
        expect(palette.querySelector("dialog")?.open).toBe(true);
        expect(document.activeElement).toBe(input);
        expect(input.getAttribute("aria-activedescendant")).toBe(selected);
        expect(event.defaultPrevented).toBe(false);
      }

      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await settled();
      expect(input.getAttribute("aria-activedescendant")).not.toBe(selected);
      escape(input);
      await settled();
      await nextFrame();
      expect(palette.querySelector("dialog")).toBeNull();
    },
  );

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "keeps document-level shortcuts out of an IME session (%o)",
    async (ime) => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, ...ime }));
      await settled();
      expect(palette.querySelector("dialog")).toBeNull();
      toggle();
      await settled();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", ...ime }));
      await settled();
      expect(palette.querySelector("dialog")?.open).toBe(true);
    },
  );

  it("does not swallow a later native cancel when the IME consumed Escape", async () => {
    toggle();
    await settled();
    const input = palette.querySelector("input")!;
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
    );
    await nextFrame();
    expect(palette.querySelector("dialog")?.open).toBe(true);
    palette.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await settled();
    expect(palette.querySelector("dialog")).toBeNull();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "toggles only on the initial shortcut, not auto-repeat or a handled key (%o)",
    async (modifier) => {
      const key = { key: "k", cancelable: true, ...modifier };
      const handled = new KeyboardEvent("keydown", key);
      handled.preventDefault();
      document.dispatchEvent(handled);
      await settled();
      expect(palette.querySelector("dialog")).toBeNull();

      document.dispatchEvent(new KeyboardEvent("keydown", key));
      await settled();
      const dialog = palette.querySelector("dialog");
      expect(dialog?.open).toBe(true);
      const repeat = new KeyboardEvent("keydown", { ...key, repeat: true });
      document.dispatchEvent(repeat);
      await settled();
      expect(repeat.defaultPrevented).toBe(true);
      expect(palette.querySelector("dialog")).toBe(dialog);
      document.dispatchEvent(new KeyboardEvent("keydown", key));
      await settled();
      expect(palette.querySelector("dialog")).toBeNull();
    },
  );

  it("opens a connected native dialog rather than a nonmodal fallback", async () => {
    toggle();
    await settled();
    const dialog = palette.querySelector("dialog");
    expect(dialog?.open).toBe(true);
    expect(attempts).toEqual([dialog]);
    expect(dialog?.hasAttribute("aria-modal")).toBe(false);
  });

  it("keeps the accessible fallback when native dialogs are unavailable", async () => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: undefined,
    });
    toggle();
    await settled();
    const dialog = palette.querySelector("dialog");
    expect(dialog?.open).toBe(true);
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
  });

  it.each([false, true])("yields a pending open to a later dialog (shadow=%s)", async (shadow) => {
    const { host, dialog, button } = otherDialog(shadow);
    whenDialogRenders(() => {
      dialog.showModal();
      button.focus();
    });
    toggle();
    await settled();
    await settled();
    expect(attempts).toEqual([dialog]);
    expect(palette.querySelector("dialog")).toBeNull();
    expect(dialog.open).toBe(true);
    expect(escape(button)).toBe(true);
    expect(shadow ? host.shadowRoot?.activeElement : document.activeElement).toBe(button);
  });

  it.each(["existing", "pending", "reopened"] as const)(
    "respects a %s dialog containing a slotted control",
    async (order) => {
      const { host, dialog, button } = otherDialog(true);
      const content = document.createElement("section");
      content.append(button);
      host.append(content);
      dialog.append(document.createElement("slot"));

      const show = () => {
        dialog.showModal();
        button.focus();
      };
      if (order !== "pending") {
        show();
      }
      if (order !== "existing") {
        whenDialogRenders(() => {
          if (order === "reopened") {
            dialog.close();
          }
          show();
        });
      }
      toggle();
      await settled();
      await settled();
      if (order === "existing") {
        const current = palette.querySelector("dialog");
        expect(current?.open).toBe(true);
        expect(attempts).toEqual([dialog, current]);
      } else {
        expect(palette.querySelector("dialog")).toBeNull();
        expect(attempts).toEqual(order === "reopened" ? [dialog, dialog] : [dialog]);
        expect(document.activeElement).toBe(button);
      }
    },
  );

  it("yields when the same lower dialog closes and reopens during the request", async () => {
    const { dialog, button } = otherDialog();
    dialog.showModal();
    button.focus();
    whenDialogRenders(() => {
      dialog.close();
      dialog.showModal();
      button.focus();
    });
    toggle();
    await settled();
    await settled();
    expect(attempts).toEqual([dialog, dialog]);
    expect(palette.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("leaves Escape to a newer dialog above an already-open palette", async () => {
    toggle();
    await settled();
    const original = palette.querySelector("dialog");
    const { dialog, button } = otherDialog();
    dialog.showModal();
    button.focus();
    expect(escape(button)).toBe(true);
    await settled();
    expect(palette.querySelector("dialog")).toBe(original);
    expect(original?.open).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it("can open over an existing modal whose open flag has not changed", async () => {
    const { dialog, button } = otherDialog();
    dialog.showModal();
    button.focus();
    // An idempotent attribute write isn't a new opening.
    whenDialogRenders(() => dialog.setAttribute("open", ""));
    toggle();
    await settled();
    const current = palette.querySelector("dialog");
    expect(current?.open).toBe(true);
    expect(attempts).toEqual([dialog, current]);
  });

  it("restores the original control inside an existing shadow dialog", async () => {
    const { host, dialog, button } = otherDialog(true);
    dialog.showModal();
    button.focus();
    toggle();
    await settled();
    const input = palette.querySelector("input")!;
    input.focus();
    escape(input);
    await settled();
    await nextFrame();
    expect(host.shadowRoot?.activeElement).toBe(button);
  });

  it.each(["Escape", "Enter"])(
    "keeps focus moved after %s before the restore frame",
    async (key) => {
      const host = document.createElement("div");
      const opener = document.createElement("button");
      host.attachShadow({ mode: "open" }).append(opener);
      const next = document.createElement("input");
      container.append(host, next);
      opener.focus();
      toggle();
      await settled();
      const input = palette.querySelector("input")!;
      input.focus();
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      await settled();
      expect(palette.querySelector("dialog")).toBeNull();

      next.focus();
      await nextFrame();
      expect(document.activeElement).toBe(next);
    },
  );

  it("restores only the last opener when two palettes close in one frame", async () => {
    const host = document.createElement("div");
    const toolbar = host.attachShadow({ mode: "open" });
    const first = document.createElement("button");
    const second = document.createElement("button");
    toolbar.append(first, second);
    container.append(host);

    for (const opener of [first, second]) {
      opener.focus();
      toggle();
      await settled();
      const input = palette.querySelector("input")!;
      input.focus();
      escape(input);
      await settled();
      expect(palette.querySelector("dialog")).toBeNull();
    }

    const staleFocus = vi.spyOn(first, "focus");
    await nextFrame();
    expect(staleFocus).not.toHaveBeenCalled();
    expect(toolbar.activeElement).toBe(second);
  });

  it("keeps a pending restore when a second open is canceled before render", async () => {
    const opener = document.createElement("button");
    container.append(opener);
    opener.focus();
    toggle();
    await settled();
    const input = palette.querySelector("input")!;
    input.focus();
    escape(input);
    await settled();
    expect(document.activeElement).toBe(document.body);

    toggle();
    expect(escape(document.body)).toBe(false);
    await settled();
    expect(attempts).toHaveLength(1);
    expect(palette.querySelector("dialog")).toBeNull();
    await nextFrame();
    expect(document.activeElement).toBe(opener);
  });

  it("does not open a dismissed render and can immediately open its replacement", async () => {
    let dismissed: HTMLDialogElement | null = null;
    whenDialogRenders((dialog) => {
      dismissed = dialog;
      toggle();
    });
    toggle();
    await settled();
    await settled();
    expect(dismissed).not.toBeNull();
    expect(palette.querySelector("dialog")).toBeNull();
    expect(attempts).toEqual([]);
    toggle();
    await settled();
    const current = palette.querySelector("dialog");
    expect(current).not.toBe(dismissed);
    expect(current?.open).toBe(true);
    expect(attempts).toEqual([current]);
  });
});
