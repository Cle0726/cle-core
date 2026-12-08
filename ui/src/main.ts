// Control UI module implements main behavior.
import "./styles.css";
import "./app/app-host.ts";
import { inferControlUiPublicAssetPath } from "./app/public-assets.ts";
import { installCapabilities } from "./lib/capabilities-cron/capabilities-boot.ts";
import { installCleSignature } from "./lib/cle-signature/cle-signature-boot.ts";
import { installCompactionGlyph } from "./lib/compaction-glyph/compaction-glyph-boot.ts";
import { installComposerTray } from "./lib/composer-extensions/composer-tray-boot.ts";
import { installPinkieCrew } from "./lib/crew/crew-boot.ts";
import { installDesensitize } from "./lib/desensitize/desensitize-boot.ts";
import { installDomWatch } from "./lib/dom-watch/dom-watch-boot.ts";
import { installLaserPointer } from "./lib/laser-pointer/laser-pointer-boot.ts";
import { installMetreAllow } from "./lib/metre-allow/metre-allow-boot.ts";
import { installMetreBackdrop } from "./lib/metre-backdrop/metre-backdrop-boot.ts";
import { installMetreBrand } from "./lib/metre-brand/metre-brand-boot.ts";
import { installMetreCite } from "./lib/metre-cite/metre-cite-boot.ts";
import { installMetreCmdout } from "./lib/metre-cmdout/metre-cmdout-boot.ts";
import { installMetreEngineUpstream } from "./lib/metre-engine-upstream/metre-engine-upstream-boot.ts";
import { installMetreFav } from "./lib/metre-fav/metre-fav-boot.ts";
import { installMetreHome } from "./lib/metre-home/metre-home-boot.ts";
import { installMetreKeymap } from "./lib/metre-keymap/metre-keymap-boot.ts";
import { installMetreLibrary } from "./lib/metre-library/metre-library-boot.ts";
import { installMetreMinimap } from "./lib/metre-minimap/metre-minimap-boot.ts";
import { installMetreNotify } from "./lib/metre-notify/metre-notify-boot.ts";
import { installMetrePins } from "./lib/metre-pins/metre-pins-boot.ts";
import { installMetrePr } from "./lib/metre-pr/metre-pr-boot.ts";
import { installMetrePrefs } from "./lib/metre-prefs/metre-prefs-boot.ts";
import { installMetreShip } from "./lib/metre-ship/metre-ship-boot.ts";
import { installMetreStageFx } from "./lib/metre-stagefx/metre-stagefx-boot.ts";
import { installMetreThumbs } from "./lib/metre-thumbs/metre-thumbs-boot.ts";
import { installMetreTransition } from "./lib/metre-transition/metre-transition-boot.ts";
import { installModeSwitcher } from "./lib/mode-switch/mode-switcher-boot.ts";
import { installMotionPreference } from "./lib/motion-preference-boot.ts";
import { installPinkieMotion } from "./lib/motion-boot.ts";
import { installNightMode } from "./lib/night-mode-boot.ts";
import { installPageWarmup } from "./lib/page-warmup-boot.ts";
import { installPinkieIcons } from "./lib/pinkie-icons-boot.ts";
import { installPlatformSurface } from "./lib/platform-surface-boot.ts";
import { installQuiet } from "./lib/quiet-boot.ts";
import { installRest } from "./lib/rest-boot.ts";
import { installRich } from "./lib/rich-math/rich-boot.ts";
import { installSessionListBridge } from "./lib/session-list-boot.ts";
import { installBiqiNotices } from "./pages/chat/biqi-notices-boot.ts";
import { installStudyDesk } from "./lib/study-desk/study-desk-boot.ts";
import { installTokenFormat } from "./lib/token-format-boot.ts";
import { installPinkieTuning } from "./lib/tuning-config-boot.ts";
import { installComposerBang } from "./pages/chat/composer-bang-boot.ts";
import { installDesktopApps } from "./pages/chat/desktop-apps-boot.ts";
import { installFirstPerson } from "./pages/chat/first-person-boot.ts";
import { installGameDemo } from "./pages/chat/game-demo-boot.ts";
import { installGameExam } from "./pages/chat/game-exam-boot.ts";
import { installGameFormStage } from "./pages/chat/game-form-stage-boot.ts";
import { installGameHud } from "./pages/chat/game-hud-boot.ts";
import { installGameLoadout } from "./pages/chat/game-loadout-boot.ts";
import { installGameShop } from "./pages/chat/game-shop-boot.ts";
import { installImageViewer } from "./pages/chat/image-viewer-boot.ts";
import { installMessageActionsBridge } from "./pages/chat/message-actions-bridge.ts";
import { installMetrePreview } from "./pages/chat/metre-preview-boot.ts";
import { installRecap } from "./lib/splash-recap/recap-boot.ts";
import { installSidebarAutohide } from "./lib/sidebar-autohide/sidebar-autohide-boot.ts";
import { installSplashFx } from "./lib/splash-recap/splash-fx-boot.ts";
import { installWorkbenchTerm } from "./lib/workbench/workbench-term-boot.ts";
import { installModelNameUtil } from "./pages/chat/model-name-util-boot.ts";
import { installPhrases } from "./pages/chat/phrases-boot.ts";
import { installPinkieEnginesSync } from "./pages/chat/pinkie-engines.ts";
import { installSelectionActions } from "./pages/chat/selection-actions-boot.ts";
import { installFeedback } from "./pages/config/feedback-boot.ts";
import { installPowerSettings } from "./pages/config/power-settings-boot.ts";
import { installSelectionToolbar } from "./pages/chat/selection-actions-toolbar.ts";
import { installToolImages } from "./pages/chat/tool-images-boot.ts";
import { installUpdateDialog } from "./pages/config/update-dialog-boot.ts";
import { installWhiteboard } from "./pages/chat/whiteboard-boot.ts";

type ViteImportMeta = ImportMeta & {
  readonly env?: {
    readonly PROD?: boolean;
  };
};

declare const OPENCLAW_CONTROL_UI_BUILD_ID: string | undefined;

const isProd = (import.meta as ViteImportMeta).env?.PROD === true;
const currentControlUiBuildId = OPENCLAW_CONTROL_UI_BUILD_ID || "dev";

syncDocumentPublicAssetLinks();
// K6-17: keep html[data-pinkie-night] in step with the native theme before first paint.
// Inert when a legacy injection already installed window.__pinkieNight.
installNightMode();
// K6-17: answer prefers-reduced-motion from the app setting (设置 → 减少动效) instead of the
// OS flag, before any other boot reads it. Inert when a legacy injection owns window.__pinkieMotion.
installMotionPreference();
installPinkieEnginesSync();
// K6: publish the typed observer/timer helpers on window.Pinkie.domWatch.
// Inert when a legacy injection already installed its own.
installDomWatch();
// K6: Metre brand home-mark and brand overlay on window.__pinkieMetreBrand (inert when legacy owns it).
installMetreBrand();
// K6: unrestricted-mode desensitize composer helper (window.__pinkieDesensitizeMini; inert when legacy owns it).
installDesensitize();
installTokenFormat();
// K6-17: native 进阶调节 store on window.PinkieTuning (inert when a legacy injection owns it).
installPinkieTuning();
// K6-17: native quiet scheduler on window.__pinkieQuiet (Metre suspend/resume); must precede installRest.
// Inert when a legacy injection owns it.
installQuiet();
// K6-18: 打盹和自动减负 on window.__pinkieRest (inert when a legacy injection owns it).
installRest();
// K6: 进阶调节 dialog & rail entry behind window.__pinkiePowerNative (inert when legacy owns window.__pinkiePower).
installPowerSettings();
// K6-17: low-priority prefetch hints for static same-origin routes.
installPageWarmup();
// K6-17: shared motion primitives on window.PinkieMotion (inert when a legacy injection owns it).
installPinkieMotion();
// K6: cold-start splash FX bridge on window.PinkieSplashFx (inert when a legacy injection owns it).
installSplashFx();
// K6: crew strip bridge window.PinkieCrew (inert when a legacy injection owns it).
installPinkieCrew();
// K6: shared compaction knot renderer (window.__pinkieCompactionGlyph); inert with the legacy injection.
installCompactionGlyph();
// K6: 「C.le.」 signature geometry on window.CleSignature / window.Pinkie.cleSignature.
// Inert when the legacy laolao-cle-signature.js injection already owns window.CleSignature.
installCleSignature();
// K6: Metre keymap (? opens the shortcut overview, Windows / Linux Ctrl+B toggles the sidebar)
// and window.Pinkie.metreKeymap.groups for the overview; inert with the legacy injection.
installMetreKeymap();
// K6: Metre whole-page moments on window.PinkieMetreStage (turn/lights/melody/lowStaff), called by
// the Metre home and backdrop scripts (inert when the legacy laolao-metre-stagefx.js injection owns it).
installMetreStageFx();
// K6: Metre's enter/leave cover on window.PinkieMetreTransition, called by the mode switcher
// (inert when the legacy laolao-metre-transition.js injection owns it).
installMetreTransition();
// K6-6: install the native window.Pinkie.modelNameUtil bridge
// (joinVersionDigits/normalizeLabel). Inert when the legacy injection
// already mounted its own modelNameUtil.
installModelNameUtil();
// K6: Metre command header (.pk-mcmd: $ 命令 · 退出码 · 复制命令 / 复制输出) on window.Pinkie.metreCmdout;
// after installDomWatch (it registers one Pinkie.domWatch.watch). Inert when laolao-metre-cmdout.js owns it.
installMetreCmdout();
// K6: Metre engine menu's 「改用本机网关 / 改回我自己的账号」 row (pk-eng-upstream event) plus the
// window.Pinkie.metreEngineUpstream.modelLabel bridge laolao-metre-engine.js still reads; decides
// at DOMContentLoaded and stays inert when laolao-metre-engine-upstream.js is loaded.
installMetreEngineUpstream();
// K6-17: install the native icon registry under window.PinkieIcons.
// Inert when a legacy injection already installed its own icons.
installPinkieIcons();
// K6-17: publish the WebGL renderer classification on window.__pinkieSurface.
// Inert when a legacy injection already owns it.
installPlatformSurface();
// K6-15: install the native selection-action registry under window.Pinkie.
// It stays inert while the legacy injection owns window.__pinkieSelectionActions.
// K6: native selection toolbar + window.__pinkieSelectionActions compat bridge for the
// registrants; inert when the legacy laolao-selection-actions.js injection is loaded.
installSelectionToolbar(installSelectionActions());
installSelectionActions();
// K6: study-game form stage (WebGL form backdrop / avatar / camp) as window.__pinkieFormStage,
// replacing laolao-game-form-stage.js; reads __pinkieGame / __pinkieBuddyRig live.
installGameFormStage();
// K6-15: native image lightbox (window.__laolaoImageViewer bridge); inert when the
// legacy injection already owns it.
installImageViewer();
// K6-26: Metre composer thumbnails open in that lightbox (window.Pinkie.metreThumbs); decides at
// DOMContentLoaded and stays inert when the legacy laolao-metre-thumbs.js injection is loaded.
installMetreThumbs();
// K6: study-game exam hall (study-desk view gameexam) as window.__pinkieGameExam, replacing
// laolao-game-exam.js; registers with the live study desk once it appears.
installGameExam();
// K6: native tool image strip (pinkie.toolTrace.list thumbnails on process rows).
// Inert when the legacy laolao-tool-images.js injection is loaded.
installToolImages();
// K6-15: show Pinkie's first-person "我" as "碧琪" in the chat window (text nodes only).
// Inert when the legacy injection owns window.__pinkieFirstPerson.
installFirstPerson();
// K6: ?game-demo FX showcase (replaces laolao-game-demo.js); inert without the parameter.
installGameDemo();
// K6: Pinkie-voiced error/warning notices with a "原文" toggle (shared domWatch observer).
// Inert when the legacy laolao-biqi-notices.js injection already owns window.__pinkieBiqiNotices.
installBiqiNotices();
// K6: Metre empty-state prompt line + page entrance (window.__pinkieMetreHome; shared domWatch).
// Inert when the legacy laolao-metre-home.js injection already owns it.
installMetreHome();
// K6: native ! command bar (window.Pinkie.composerBang + settings switch card); decides at
// DOMContentLoaded and stays inert when the legacy laolao-composer-bang.js injection is loaded.
installComposerBang();
// K6-18: 帮碧琪变好 settings card + first-launch question; decides at DOMContentLoaded and stays
// inert when the legacy laolao-feedback.js injection is loaded.
installFeedback();
// K6: Metre 对话/技能 settings cards, send-key Enter intercept and pending auto-scroll. Raises
// window.__pinkieMetrePrefsNative first; the legacy laolao-metre-prefs.js returns when it sees it.
installMetrePrefs();
// N11b: native metre-preview chips (window.Pinkie.metrePreview); decides at
// DOMContentLoaded and stays inert when the legacy laolao-metre-preview.js injection owns it.
installMetrePreview();
// K6: 演示工具箱 first half (overlay canvas, laser / pen / highlighter, left toolbar, keys).
// Raises window.__pinkieLaserNative now for the legacy laolao-laser-pointer.js guard, attaches
// at DOMContentLoaded and stays inert when the injection already published window.__laolaoLaser.
installLaserPointer();
// K6-2d: install the native session-list compat bridge under window.PinkieSessionList.
// Inert while a legacy injection (or a future real implementation) already owns it.
installSessionListBridge();
// K6: native Metre favourite models bridge (window.Pinkie.metre.fav); inert when legacy injection owns it.
installMetreFav();
// K6-6: native window.__pinkieMessageActions compat bridge (historyItem / reloadHistory / paint
// for the injections that still read it); decides at DOMContentLoaded and stays inert while the
// legacy laolao-message-actions.js owns it.
installMessageActionsBridge();
// K6: Metre citation badges / sources row / hover card (window.Pinkie.metreCite);
// inert when the legacy laolao-metre-cite.js injection already owns it.
installMetreCite();
// K6: study-game shop / gacha / wardrobe / codex views as window.__pinkieGameShop, replacing
// laolao-game-shop.js; registers with the live study desk once it appears.
installGameShop();
// K6: Metre library viewer 「在工作台打开」 strip + read-only preview (window.Pinkie.metreLibrary);
// inert with the legacy injection.
installMetreLibrary();
// K6: composer 「工具箱」 tray (laolao-composer-tray.js); no window global,
// inert while the legacy injection owns window.__pinkieComposerTray.
installComposerTray();
// K6: Metre「允许的命令」card in the Pinkie settings popover (exec.approvals allowlist).
// Inert when the legacy injection already owns Pinkie.metreAllow.
installMetreAllow();
// K6: Metre engine-drawer「Ship」bar (提交… / 开 PR…) under Pinkie.metre.ship, found via the
// shared Pinkie.domWatch; inert when the legacy laolao-metre-ship injection already owns it.
installMetreShip();
// K6: Metre 底部像素画带 (window.Pinkie.metreBackdrop); decides at DOMContentLoaded and stays
// inert when the legacy laolao-metre-backdrop.js injection is loaded.
installMetreBackdrop();
// K6: native Metre timeline minimap rail (window.Pinkie.metreMinimap); inert when legacy injection owns it.
installMetreMinimap();
// K6: native update card (window.__pinkieUpdateDialog / __pinkieUpdateResult /
// __pinkieUpdateProgress, called by the desktop shells). Inert when the legacy
// laolao-update-dialog.js injection already owns them.
installUpdateDialog();
// K6: Metre「PR」page (审查 / 跟进 / 合并) + workbench status-bar item (Pinkie.metrePr);
// inert when the legacy laolao-metre-pr injection already owns it.
installMetrePr();
// K6: Thinking-mode collaborative whiteboard (window.Pinkie.whiteboard);
// inert when the legacy laolao-whiteboard.js injection already owns it.
installWhiteboard();
// K6-25: publish the native per-session terminal logic on window.Pinkie.workbench.term
// (read synchronously by laolao-workbench.js). Inert when laolao-workbench-term.js owns it.
installWorkbenchTerm();
// K6: Metre background-session completion notifier (window.Pinkie.metreNotify);
// inert when the legacy laolao-metre-notify.js injection already owns it.
installMetreNotify();
// K6: cron + connectors settings panels (window.__pinkieCapabilities; composer
// deep-research toggle is wired by #479); inert when legacy laolao-capabilities.js owns it.
installCapabilities();
installRich();
// K6: native mode switcher (catalog, dock, menu, transition).
installModeSwitcher();
// K6: monthly recap card on startup home & settings (replaces laolao-recap.js);
// zero new window.__* globals, DOM-idempotent with the legacy injection.
installRecap();
// K6: native desktop apps surface; inert with the legacy injection.
installDesktopApps();
// K6: sidebar auto-hide (收起后完全隐藏，左边缘留把手); inert while the legacy
// injection owns window.__pinkieSidebarAutohide.
installSidebarAutohide();
// K6: Metre 置顶消息 (per-message「置顶」key + 「已置顶 N 条」bar, window.Pinkie.metre.pins);
// decides at DOMContentLoaded and stays inert when the legacy laolao-metre-pins.js injection ran.
installMetrePins();
// K6: Chinese UI phrase localization & failure-card projection (window.Pinkie.phrases);
// inert when legacy laolao-phrases.js already owns it.
installPhrases();
// N10: native Study Desk host (replaces laolao-study-desk.js). Inert while the DOM still carries
// the legacy laolao-study-desk.js script tag. Passes syncNightMode so the day/night toggle
// re-applies the night attribute.
installStudyDesk();
// K6: study-game client, camp (desk view today) and HUD as window.__pinkieGame
// (replaces laolao-game-hud.js).
installGameHud();
// K6: study-game loadout (equipped styles, emblems, demos) as window.__pinkieLoadout, replacing
// laolao-game-loadout.js; reads the live desk / game / FX names. Inert when the name is taken.
installGameLoadout();

if (isProd && "serviceWorker" in navigator) {
  const swUrl = new URL(inferControlUiPublicAssetPath("sw.js"), window.location.origin);
  swUrl.searchParams.set("v", currentControlUiBuildId);
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "sw-updated" && event.data.version !== currentControlUiBuildId) {
      window.location.reload();
    }
  });
  void navigator.serviceWorker.register(swUrl, { updateViaCache: "none" });
} else if (!isProd && "serviceWorker" in navigator) {
  // Unregister any leftover dev SW to avoid stale cache issues.
  void navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const r of registrations) {
      void r.unregister();
    }
  });
}

function syncDocumentPublicAssetLinks() {
  setDocumentLinkHref('link[rel="icon"][type="image/svg+xml"]', "favicon.svg");
  setDocumentLinkHref('link[rel="icon"][type="image/png"]', "favicon-32.png");
  setDocumentLinkHref('link[rel="apple-touch-icon"]', "apple-touch-icon.png");
  setDocumentLinkHref('link[rel="manifest"]', "manifest.webmanifest");
}

function setDocumentLinkHref(
  selector: string,
  asset: Parameters<typeof inferControlUiPublicAssetPath>[0],
) {
  const link = document.querySelector<HTMLLinkElement>(selector);
  if (!link) {
    return;
  }
  link.href = inferControlUiPublicAssetPath(asset);
}
