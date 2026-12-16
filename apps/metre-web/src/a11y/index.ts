export type { FocusLayer, FocusLayerHandle } from "./focus-manager.js";
export { FocusManager } from "./focus-manager.js";

export type {
  ShortcutAction,
  ShortcutKeyEvent,
  ShortcutLayerDescriptor,
  ShortcutLayerId,
} from "./shortcut-router.js";
export {
  SHORTCUT_LAYER_PRIORITY,
  ShortcutRouter,
  classifyShortcutAction,
  isImeEvent,
} from "./shortcut-router.js";

export {
  EDITOR_TARGET_SELECTOR,
  MODAL_SELECTOR,
  TYPING_TARGET_SELECTOR,
  collectEventPathElements,
  deepActiveElement,
  hasOpenModal,
  isEditorElement,
  isInsideModalElement,
  isTypingElement,
  toShortcutKeyEvent,
} from "./keyboard-guard.js";
