// Monaco is loaded by the workbench on demand. Publish only a loader here.
import { installCodeEditorLoader } from "../lib/workbench/code-editor-boot.ts";

export function install(): void {
  installCodeEditorLoader();
}
