// K8-3 component gallery (`?gallery=1`): a standalone Lit element that
// renders every named shell component once, from the deterministic fixtures
// in ./gallery-fixtures.ts, so a PR touching one component's markup/styles
// shows up in a screenshot without needing a full end-to-end scenario.
//
// Each section renders into light DOM (see createRenderRoot below) so the
// shared design-token stylesheets main.ts already imports globally apply to
// every section exactly as they do in the live shell -- a shadow root here
// would silently starve each section of those tokens.
//
// Mounted only from main.ts's bootstrap() behind `parseGalleryQuery`'s
// `show === true` branch (see that module's header) -- this file is never
// imported from a production code path.

import { LitElement, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { FocusManager } from "../../a11y/index.js";
import { buildGalleryFixtures, type GalleryTheme } from "./gallery-fixtures.js";
import "./gallery-page.css";

import "../../components/sidebar/metre-sidebar-panel.js";
import "../../components/topbar/metre-topbar.js";
import "../../components/thread/metre-timeline.js";
import "../../components/composer/metre-composer-bar.js";
import "../../components/composer/metre-tempo-chip.js";
import "../../components/shell/metre-home-stage.js";
import "../../components/ensemble/metre-ensemble-board.js";
import "../../components/approval/metre-approval-modal.js";
import "../../components/search/metre-command-palette.js";
import "../../components/engine-menu/metre-engine-menu.js";
import "../../components/approval/metre-ask-card.js";
import "../../components/settings/metre-settings-panel.js";
import "../../components/approval/metre-lock-gate.js";
import "../../components/composer/metre-draft-stash.js";
import {
  DRAFT_STASH_STORAGE_PREFIX,
  type DraftStashStorage,
} from "../../components/composer/draft-stash.js";
import "../../components/pin-bar/metre-message-pins.js";
import { pinIdForTurn } from "../../components/thread/metre-timeline.js";
import { extractReadableMessage } from "../../components/thread/metre-turn-item.js";
import {
  MESSAGE_PINS_STORAGE_PREFIX,
  pinPreview,
  type MessagePin,
  type MessagePinStorage,
} from "../../components/pin-bar/message-pins.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";
import { FROZEN_TIME_MS } from "../frozen-clock.js";

const GALLERY_STASH_SESSION = "agent:metre:gallery";
/** Fixed clock so the stash menu's relative times are deterministic. */
const GALLERY_STASH_NOW = 1_700_000_000_000;
const galleryStashNow = (): number => GALLERY_STASH_NOW;

/** In-memory storage seeded with two stashed drafts (never touches real localStorage). */
function galleryStashStorage(): DraftStashStorage {
  const items = [
    { id: "g1", text: "把发布清单再过一遍，重点看回滚步骤和监控告警是否齐全", at: GALLERY_STASH_NOW - 5 * 60_000 },
    { id: "g2", text: "补一张夜间主题的截图", at: GALLERY_STASH_NOW - 2 * 3_600_000 },
  ];
  const data = new Map([[DRAFT_STASH_STORAGE_PREFIX + GALLERY_STASH_SESSION, JSON.stringify(items)]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const GALLERY_PIN_SESSION = "agent:metre:gallery";

/** Pins the first two pinnable fixture messages, deterministically (fixed `at`). */
function galleryPins(items: readonly ThreadTurnItem[]): readonly MessagePin[] {
  const pins: MessagePin[] = [];
  for (const item of items) {
    const id = pinIdForTurn(item);
    if (!id || item.type !== "event") {
      continue;
    }
    const readable = extractReadableMessage(item.kind, item.envelope.payload);
    if (readable?.role) {
      pins.push({ id, role: readable.role, text: pinPreview(readable.text), at: pins.length + 1 });
    }
    if (pins.length === 2) {
      break;
    }
  }
  return pins;
}

/** In-memory storage seeded with `pins`, so the gallery never touches real localStorage. */
function galleryPinStorage(pins: readonly MessagePin[]): MessagePinStorage {
  const data = new Map([[MESSAGE_PINS_STORAGE_PREFIX + GALLERY_PIN_SESSION, JSON.stringify(pins)]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function galleryEvent(sequence: number, kind: string, payload: Record<string, unknown>, foldKey: string): ThreadTurnItem {
  return {
    type: "event",
    id: `ev-${sequence}`,
    sequence,
    threadId: "gallery-timeline",
    kind,
    foldKey,
    envelope: { sequence, threadId: "gallery-timeline", kind, at: FROZEN_TIME_MS, payload },
  };
}

/** Subagent timeline cards: one with a known session key (jump button), one keyed only by a toolu_ id (no button). */
const GALLERY_SUBAGENT_ITEMS: readonly ThreadTurnItem[] = [
  galleryEvent(1, "subagent.updated", { childThreadId: "gallery-s3", title: "补截图", status: "completed", summary: "日/夜截图已补齐" }, "gallery-s3"),
  galleryEvent(2, "subagent.updated", { id: "toolu_01Gallery", title: "日志排查", status: "running" }, "toolu_01Gallery"),
];

/** One gallery section's heading + rendered component, wrapped so the
 * capture harness can locate each section by a stable `data-gallery-section`
 * attribute regardless of internal layout changes. */
function section(
  name: string,
  body: TemplateResult,
  maxWidth?: string,
  only?: string | null,
): TemplateResult {
  return html`
    <section
      class="gallery-section"
      data-gallery-section=${name}
      style=${maxWidth ? `max-width:${maxWidth}` : nothing}
      ?hidden=${Boolean(only) && only !== name}
    >
      <h2 class="gallery-section__title">${name}</h2>
      <div class="gallery-section__body">${body}</div>
    </section>
  `;
}

@customElement("metre-gallery-page")
export class MetreGalleryPage extends LitElement {
  /** Day/night choice, read once from the `?theme=` query param by main.ts
   * and applied to <html> the same way scenario mode does -- this property
   * is informational only (it labels the page) and does not itself repaint
   * anything, since the real paint happens via theme-controller.ts before
   * this element even mounts. */
  @property({ type: String }) theme: GalleryTheme = "day";

  /** `?only=<data-gallery-section value>` from `parseGalleryQuery`. `null`
   * renders every section normally. Set, every non-matching section is
   * hidden (not removed) via the `hidden` attribute -- this keeps a single
   * page load/fixture build reusable for isolating one of the three
   * fixed-position overlay sections (`metre-approval-modal`,
   * `metre-command-palette`, `metre-lock-gate`) that otherwise all stack on
   * top of each other and of the rest of the page when mounted together
   * (see `gallery-fixtures.ts`'s `GalleryQuerySuccess.only` doc). */
  @property({ type: String }) only: string | null = null;

  /** One FocusManager instance shared by every <metre-engine-menu> section,
   * mirroring metre-app.ts's single-instance-per-shell pattern (see that
   * file's `private readonly focusManager = new FocusManager()`). Gallery
   * mode never actually opens an overlay stack, so this exists only to
   * satisfy <metre-engine-menu>'s required `focusManager!` property. */
  private readonly focusManager = new FocusManager();

  /** Built once per page load, not per render -- buildGalleryFixtures() is a
   * pure function of no arguments, so caching the result avoids rebuilding
   * identical scenario-derived data (timeline items, approval queue) on
   * every Lit update pass. */
  private readonly fixtures = buildGalleryFixtures();

  /** Shared by both draft-stash sections. */
  private readonly stashStorage = galleryStashStorage();

  /** Two pinned fixture messages for the pin sections, plus the in-memory storage holding them. */
  private readonly pins = galleryPins(this.fixtures.timelineItems);
  private readonly pinStorage = galleryPinStorage(this.pins);

  override createRenderRoot(): this {
    return this;
  }

  override render(): TemplateResult {
    const f = this.fixtures;
    // Binds this.only into every section() call below without threading it
    // through each of the eleven call sites individually.
    const sectionF = (name: string, body: TemplateResult, maxWidth?: string): TemplateResult =>
      section(name, body, maxWidth, this.only);
    return html`
      <main class="gallery-page" data-gallery-theme=${this.theme}>
        ${sectionF(
          "metre-sidebar-panel",
          html`<metre-sidebar-panel .roots=${f.sidebar.roots} .selectedKey=${f.sidebar.selectedKey}></metre-sidebar-panel>`,
          "320px",
        )}
        ${sectionF(
          "metre-topbar",
          html`<metre-topbar
            .sessionLabel=${f.topbar.sessionLabel}
            .runningCount=${f.topbar.runningCount}
            .activePaneMode=${f.topbar.activePaneMode}
            .locked=${f.topbar.locked}
            .theme=${this.theme === "night" ? "dark" : "light"}
            ?sidebar-expanded=${f.topbar.sidebarExpanded}
          ></metre-topbar>`,
        )}
        ${sectionF(
          "metre-timeline",
          html`<metre-timeline .items=${f.timelineItems}></metre-timeline>`,
          "760px",
        )}
        ${sectionF(
          "metre-timeline (subagent)",
          html`<metre-timeline .items=${GALLERY_SUBAGENT_ITEMS}></metre-timeline>`,
          "760px",
        )}
        ${sectionF(
          "metre-timeline (pins)",
          html`<metre-timeline
            .items=${f.timelineItems}
            .sessionKey=${GALLERY_PIN_SESSION}
            .pinStorage=${this.pinStorage}
          ></metre-timeline>`,
          "760px",
        )}
        ${sectionF(
          "metre-message-pins (open)",
          html`<metre-message-pins .pins=${this.pins} .open=${true}></metre-message-pins>`,
          "760px",
        )}
        ${sectionF(
          "metre-composer-bar + metre-home-stage",
          html`
            <metre-home-stage .model=${f.homeStage}></metre-home-stage>
            <metre-composer-bar
              .value=${f.composer.value}
              ?streaming=${f.composer.streaming}
              ?disabled=${f.composer.disabled}
            >
              <metre-engine-menu
                slot="leading"
                .focusManager=${this.focusManager}
                .menuState=${f.engineMenuState}
              ></metre-engine-menu>
              <metre-tempo-chip slot="tempo"></metre-tempo-chip>
            </metre-composer-bar>
          `,
          "760px",
        )}
        ${sectionF(
          "metre-draft-stash (closed)",
          html`<metre-composer-bar .value=${f.composer.value}>
            <metre-draft-stash
              slot="stash"
              .draft=${f.composer.value}
              .sessionKey=${GALLERY_STASH_SESSION}
              .storage=${this.stashStorage}
              .now=${galleryStashNow}
            ></metre-draft-stash>
          </metre-composer-bar>`,
          "760px",
        )}
        ${sectionF(
          "metre-draft-stash (open)",
          html`<div style="padding-top:140px">
            <metre-composer-bar .value=${""}>
              <metre-draft-stash
                slot="stash"
                .draft=${""}
                .sessionKey=${GALLERY_STASH_SESSION}
                .storage=${this.stashStorage}
                .now=${galleryStashNow}
                .open=${true}
              ></metre-draft-stash>
            </metre-composer-bar>
          </div>`,
          "760px",
        )}
        ${sectionF(
          "metre-ensemble-board",
          html`<metre-ensemble-board .model=${f.ensembleBoard}></metre-ensemble-board>`,
        )}
        ${sectionF(
          "metre-approval-modal",
          html`<metre-approval-modal .queue=${f.approvalQueue} .controller=${null}></metre-approval-modal>`,
        )}
        ${sectionF(
          "metre-command-palette",
          html`<metre-command-palette ?open=${true} .candidates=${f.commandPaletteCandidates}></metre-command-palette>`,
          "480px",
        )}
        ${sectionF(
          "metre-engine-menu",
          html`<metre-engine-menu .focusManager=${this.focusManager} .menuState=${f.engineMenuState}></metre-engine-menu>`,
          "320px",
        )}
        ${sectionF(
          "metre-ask-card",
          html`<metre-ask-card .question=${f.askCard.question} .options=${f.askCard.options}></metre-ask-card>`,
          "480px",
        )}
        ${sectionF(
          "metre-settings-panel",
          html`<metre-settings-panel .model=${f.settings}></metre-settings-panel>`,
          "480px",
        )}
        ${sectionF(
          "metre-lock-gate",
          html`<metre-lock-gate .status=${f.lockStatus} .controller=${null} dismissible></metre-lock-gate>`,
        )}
      </main>
    `;
  }
}
