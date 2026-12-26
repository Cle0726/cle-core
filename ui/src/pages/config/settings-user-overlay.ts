import { html, nothing, render, type TemplateResult } from "lit";
import type { DomWatchApi } from "../../lib/dom-watch/dom-watch-boot.ts";
import { poll, type TimerHandle } from "../../lib/dom-watch/dom-watch.ts";

// Common settings are independent of the router's scrolling/transforming content
// container. Anchor them to this page's header, like the Product shell, rather
// than measuring an unrelated header or competing with the legacy overlay.
export class SettingsUserOverlay {
  private root?: HTMLElement;
  private header?: HTMLElement;
  private observer?: ResizeObserver;
  private positionPoll?: TimerHandle;
  private updatePosition = () => {
    if (!this.header || !this.root) {
      return;
    }
    const bounds = this.header.getBoundingClientRect();
    this.root.style.left = `${bounds.left}px`;
    this.root.style.width = `${bounds.width}px`;
    this.root.style.top = `${Math.max(0, bounds.bottom + 10)}px`;
  };

  constructor(private readonly page: HTMLElement) {}

  sync(content: TemplateResult) {
    const doc = this.page.ownerDocument;
    const win = doc.defaultView;
    const header = this.page.querySelector<HTMLElement>(".content-header");
    if (
      !this.page.isConnected ||
      !win ||
      !header ||
      Reflect.get(win, "__laolaoUserSettingsPageLoaded")
    ) {
      this.dispose();
      return;
    }
    if (!this.root) {
      this.root = doc.createElement("div");
      this.root.className = "pinkie-native-settings-overlay";
      if (doc.documentElement.dataset.pinkieNativeGlass === "1") {
        this.root.id = "laolao-user-settings";
        this.root.classList.add("pinkie-user-settings");
        doc.body.dataset.pinkieUserSettings = "1";
      }
      doc.body.append(this.root);
      this.page.setAttribute("data-pinkie-native-settings", "1");
      win.addEventListener("resize", this.updatePosition);
      win.addEventListener("scroll", this.updatePosition, true);
      // A late rail/header reflow can move the header without resizing its own
      // box. Match the Product owner’s shared 1s remeasurement while mounted,
      // in addition to immediate resize/scroll and ResizeObserver updates.
      const root = this.root;
      const refresh = () => {
        if (this.root !== root) {
          return;
        }
        if (!this.page.isConnected || Reflect.get(win, "__laolaoUserSettingsPageLoaded")) {
          this.dispose();
          return;
        }
        this.updatePosition();
      };
      const domWatch = (win as unknown as { Pinkie?: { domWatch?: Pick<DomWatchApi, "poll"> } })
        .Pinkie?.domWatch;
      this.positionPoll =
        typeof domWatch?.poll === "function" ? domWatch.poll(refresh, 1000) : poll(refresh, 1000);
    }
    if (this.header !== header) {
      this.header = header;
      this.observer?.disconnect();
      if (typeof win.ResizeObserver === "function") {
        this.observer = new win.ResizeObserver(this.updatePosition);
        this.observer.observe(header);
      }
    }
    this.updatePosition();
    const scrollClass = this.root.id
      ? "pinkie-user-settings__scroll"
      : "pinkie-native-settings-overlay__scroll";
    render(html`<main class=${scrollClass}>${content}</main>`, this.root);
  }

  dispose() {
    const win = this.page.ownerDocument.defaultView;
    win?.removeEventListener("resize", this.updatePosition);
    win?.removeEventListener("scroll", this.updatePosition, true);
    this.observer?.disconnect();
    this.positionPoll?.stop();
    this.positionPoll = undefined;
    this.observer = undefined;
    this.header = undefined;
    if (this.root) {
      render(nothing, this.root);
      this.root.remove();
      if (this.root.id && !this.page.ownerDocument.getElementById(this.root.id)) {
        this.page.ownerDocument.body.removeAttribute("data-pinkie-user-settings");
      }
      this.root = undefined;
    }
    this.page.removeAttribute("data-pinkie-native-settings");
  }
}
