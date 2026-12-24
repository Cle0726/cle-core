// Publish the Metre composer layout contract from one active native owner.
const SPACE = "--metre-run-space";
const SHOWN = "pk-run-on";
type ChatPane = HTMLElement & { active?: boolean };

export function createRunStatusPlacement(
  host: Window,
  activeVisible: () => object | undefined,
  ownsBridge: () => boolean,
) {
  const doc = host.document;
  const root = doc.documentElement;
  let frame: number | undefined;
  let previousSource: object | undefined;
  let previousEngine = false;
  let lastMeasure = 0;
  let previous: { space: string; priority: string; shown: boolean } | undefined;
  let writtenSpace = "";
  let writtenShown = false;
  let disposed = false;

  function clear() {
    if (frame !== undefined) {
      host.cancelAnimationFrame(frame);
      frame = undefined;
    }
    if (previous && ownsBridge()) {
      if (root.style.getPropertyValue(SPACE) === writtenSpace) {
        if (previous.space) {
          root.style.setProperty(SPACE, previous.space, previous.priority);
        } else {
          root.style.removeProperty(SPACE);
        }
      }
      if (root.classList.contains(SHOWN) === writtenShown) {
        root.classList.toggle(SHOWN, previous.shown);
      }
    }
    previous = undefined;
    previousSource = undefined;
    lastMeasure = 0;
  }
  function measure() {
    frame = undefined;
    const source = activeVisible();
    if (disposed || !ownsBridge() || !source || root.dataset.laolaoMode !== "metre") {
      clear();
      return;
    }
    const pane = [...doc.querySelectorAll<ChatPane>("openclaw-chat-pane")].find(
      (candidate) => candidate.active === true,
    );
    if (!pane) {
      clear();
      return;
    }
    const engine = root.dataset.pkEngine === "on";
    const anchor =
      (engine && (pane.querySelector(".pk-eng-input") ?? doc.querySelector(".pk-eng-input"))) ||
      pane.querySelector(".agent-chat__input") ||
      pane.querySelector(".agent-chat__composer-shell");
    const rect = anchor && anchor.getBoundingClientRect();
    if (!rect || !rect.width || !Number.isFinite(rect.top)) {
      clear();
      return;
    }
    const width =
      pane.querySelector(".pinkie-run-native-container")?.getBoundingClientRect().width ||
      rect.width;
    previous ??= {
      space: root.style.getPropertyValue(SPACE),
      priority: root.style.getPropertyPriority(SPACE),
      shown: root.classList.contains(SHOWN),
    };
    writtenSpace = `${Math.ceil(host.innerHeight - rect.top + 78)}px`;
    writtenShown = width >= 520;
    if (root.style.getPropertyValue(SPACE) !== writtenSpace) {
      root.style.setProperty(SPACE, writtenSpace);
    }
    root.classList.toggle(SHOWN, writtenShown);
    previousSource = source;
    previousEngine = engine;
    lastMeasure = Date.now();
  }
  function sync(force = false) {
    const source = activeVisible();
    if (disposed || !ownsBridge() || !source || root.dataset.laolaoMode !== "metre") {
      clear();
      return;
    }
    if (
      !force &&
      previousSource === source &&
      previousEngine === (root.dataset.pkEngine === "on") &&
      Date.now() - lastMeasure < 5000
    ) {
      return;
    }
    if (frame === undefined) {
      frame = host.requestAnimationFrame(measure);
    }
  }
  const refresh = () => sync(true);
  const onInput = (event: Event) => {
    if (
      event.target instanceof Element &&
      event.target.closest(".agent-chat__input, .pk-eng-input")
    ) {
      refresh();
    }
  };
  const onVisibility = () => {
    if (!doc.hidden) {
      refresh();
    }
  };
  host.addEventListener("resize", refresh);
  host.addEventListener("laolao:modechange", refresh);
  host.addEventListener("pinkie:motion-change", refresh);
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("visibilitychange", onVisibility);
  return {
    sync,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      clear();
      host.removeEventListener("resize", refresh);
      host.removeEventListener("laolao:modechange", refresh);
      host.removeEventListener("pinkie:motion-change", refresh);
      doc.removeEventListener("input", onInput, true);
      doc.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
