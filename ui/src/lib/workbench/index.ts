/**
 * index.ts — namespaced re-exports of all workbench modules.
 *
 * Each module is re-exported under its own namespace (`export * as Name from "./file.ts"`)
 * rather than flattened with `export *`, so that same-named exports across modules (e.g.
 * multiple `Disposable` or `OpenFileOptions`-shaped types) never collide into a TS2308
 * duplicate-export error.
 */

export * as workbenchTypes from "./types.ts";
export * as workbenchMonacoTypes from "./monaco-types.ts";
export * as workbenchCore from "./workbench.ts";
export * as workbenchCodeEditor from "./code-editor.ts";
export * as workbenchNotebook from "./notebook.ts";
export * as workbenchTerminal from "./terminal.ts";
export * as workbenchStatusBar from "./status-bar.ts";
export * as workspaceFocus from "./workspace-focus.ts";
export * as workbenchSearch from "./workbench-search.ts";
export * as workbenchScmExt from "./workbench-scm-ext.ts";
export * as workbenchPanelTerm from "./workbench-panel-term.ts";
export * as workbenchShell from "./workbench-shell.ts";
