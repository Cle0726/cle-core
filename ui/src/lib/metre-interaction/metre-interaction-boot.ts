import { createMetreInteraction, type MetreInteraction } from "./metre-interaction.ts";

const NATIVE_MARKER = "data-pinkie-metre-interaction-native";
const nativeStyles = new WeakMap<Document, Readonly<MetreInteraction>>();
const LEGACY_SELECTOR = 'script[src*="laolao-metre-interaction.js"]';
const SCRIPT_TYPE =
  /^(?:module|(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i;

type MetreInteractionWindow = Window & {
  Pinkie?: Record<string, unknown> & { metreInteraction?: Readonly<MetreInteraction> };
};

export function installMetreInteraction(
  win: MetreInteractionWindow | undefined = globalThis.window,
) {
  const doc = win?.document;
  if (
    !doc ||
    win.Pinkie?.metreInteraction ||
    Array.from(doc.querySelectorAll<HTMLScriptElement>(LEGACY_SELECTOR)).some((script) => {
      const type = script.type.trim().split(";")[0].trim();
      return (
        (!type || SCRIPT_TYPE.test(type)) && (type.toLowerCase() === "module" || !script.noModule)
      );
    })
  ) {
    return null;
  }

  const pinkie = (win.Pinkie ??= {});
  const { api, dispose } = createMetreInteraction(win, doc);
  pinkie.metreInteraction = api;
  // The boot stylesheet is bundled even in Product coexistence; only native
  // ownership enables its selectors, without increasing their specificity.
  nativeStyles.set(doc, api);
  doc.documentElement.setAttribute(NATIVE_MARKER, "");
  return {
    api,
    dispose() {
      if (pinkie.metreInteraction === api) {
        delete pinkie.metreInteraction;
      }
      if (nativeStyles.get(doc) === api) {
        nativeStyles.delete(doc);
        doc.documentElement.removeAttribute(NATIVE_MARKER);
      }
      dispose();
    },
  };
}
