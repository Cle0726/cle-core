// Monaco is loaded on demand by the native or legacy workbench; publish the feature loader only.
import { installCodeEditorLoader } from "../lib/workbench/code-editor-boot.ts";

export function install(): void {
  installCodeEditorLoader();
}
