/**
 * monaco-types.ts — structural stand-ins for the subset of the `monaco-editor` public API
 * that `code-editor.ts` relies on. `monaco-editor` is not a dependency of this package (the
 * runtime Monaco instance is injected by the host), so these are hand-written structural
 * types kept in sync with actual usage in `code-editor.ts`, not a copy of the real typings.
 *
 * Zero `any`: unknown-typed fields/callbacks are intentionally loose so every real call site
 * in `code-editor.ts` still typechecks without the full upstream `monaco-editor` package.
 */

export type MarkerSeverity = number;

export interface Position {
  lineNumber: number;
  column: number;
}

export interface Range {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface Uri {
  scheme?: string;
  authority?: string;
  path?: string;
  query?: string;
  fragment?: string;
  fsPath?: string;
  toString(skipEncoding?: boolean): string;
}

export interface IDisposable {
  dispose(): void;
}

export namespace editor {
  export interface ITextModel {
    uri: Uri;
    getFullModelRange(): Range;
    getLanguageId(): string;
    getLineContent(lineNumber: number): string;
    getLineCount(): number;
    getLineMaxColumn(lineNumber: number): number;
    getVersionId(): number;
    getValue(): string;
    getValueInRange(range: Range): string;
    getWordUntilPosition(position: Position): {
      word: string;
      startColumn: number;
      endColumn: number;
    };
    isDisposed(): boolean;
    onDidChangeContent(listener: (e: unknown) => void): IDisposable;
    onWillDispose(listener: () => void): IDisposable;
    pushEditOperations(
      beforeCursorState: unknown,
      editOperations: unknown[],
      cursorStateComputer: unknown,
    ): unknown;
  }

  export interface IContentWidget {
    getId(): string;
    getDomNode(): HTMLElement;
    getPosition(): { position: Position | null; preference: number[] } | null;
    allowEditorOverflow?: boolean;
    dispose?: () => void;
  }

  export interface IStandaloneCodeEditor {
    addAction(descriptor: Record<string, unknown>): IDisposable;
    addContentWidget(widget: IContentWidget): void;
    createDecorationsCollection(decorations?: unknown[]): {
      set(d: unknown[]): void;
      clear(): void;
    };
    executeEdits(source: string | null | undefined, edits: unknown[]): boolean;
    focus(): void;
    getModel(): ITextModel | null;
    getRawOptions(): { readOnly?: boolean };
    onDidChangeModel(listener: () => void): IDisposable;
    getSelection():
      | (Range & {
          isEmpty?: () => boolean;
          getStartPosition?: () => Position;
          getEndPosition?: () => Position;
        })
      | null;
    pushUndoStop(): boolean;
    removeContentWidget(widget: IContentWidget): void;
    restoreViewState(state: unknown): void;
    saveViewState(): unknown;
    trigger(source: string | null | undefined, handlerId: string, payload?: unknown): void;
    updateOptions(newOptions: Record<string, unknown>): void;
  }
}

export namespace languages {
  export type CompletionItemKind = number;

  export interface CompletionItem {
    label: string | { label: string; detail?: string; description?: string };
    kind: number;
    insertText: string;
    range?: Range | { insert: Range; replace: Range };
    detail?: string;
    documentation?: string | { value: string };
    sortText?: string;
    filterText?: string;
    preselect?: boolean;
    insertTextRules?: number;
    tags?: number[];
    additionalTextEdits?: Array<{ range: Range; text: string }>;
    commitCharacters?: string[];
    [key: string]: unknown;
  }

  export interface DocumentSymbol {
    name: string;
    detail: string;
    kind: number;
    tags: number[];
    range: Range;
    selectionRange: Range;
    children?: DocumentSymbol[];
  }

  export interface IWorkspaceTextEdit {
    resource: Uri;
    textEdit: { range: Range; text: string };
    versionId?: number;
  }

  export interface CodeAction {
    title: string;
    kind?: string;
    isPreferred?: boolean;
    edit?: { edits: IWorkspaceTextEdit[] };
    command?: { id: string; title: string; arguments?: unknown[] };
    diagnostics?: unknown[];
  }
}

export interface MonacoApi {
  KeyCode: { Backslash: number; F5: number; KeyI: number; KeyN: number; [k: string]: number };
  KeyMod: { Alt: number; CtrlCmd: number; WinCtrl: number; [k: string]: number };
  MarkerSeverity: { Error: number; Warning: number; Info: number; Hint: number };
  MarkerTag: { Deprecated: number; Unnecessary: number };
  Range: new (
    startLineNumber: number,
    startColumn: number,
    endLineNumber: number,
    endColumn: number,
  ) => Range;
  Selection: new (sLine: number, sCol: number, eLine: number, eCol: number) => Range;
  Uri: {
    file(path: string): Uri;
    parse(value: string, strict?: boolean): Uri;
    from(components: {
      scheme: string;
      authority?: string;
      path?: string;
      query?: string;
      fragment?: string;
    }): Uri;
  };
  editor: {
    ContentWidgetPositionPreference: { EXACT?: number; ABOVE: number; BELOW: number };
    getModel(uri: Uri): editor.ITextModel | null;
    registerEditorOpener(opener: {
      openCodeEditor(
        source: unknown,
        resource: Uri,
        selectionOrPosition?: unknown,
      ): boolean | Promise<boolean>;
    }): IDisposable;
    setModelMarkers(model: editor.ITextModel, owner: string, markers: unknown[]): void;
  };
  languages: {
    CompletionItemInsertTextRule: { InsertAsSnippet: number };
    CompletionItemKind: Record<string, number>;
    CompletionItemTag: { Deprecated: number };
    registerCodeActionProvider(
      lang: string,
      provider: {
        provideCodeActions(
          model: editor.ITextModel,
          range: Range,
          context: {
            markers: Array<{
              owner?: string;
              startLineNumber: number;
              startColumn: number;
              endLineNumber: number;
              endColumn: number;
              message: string;
              severity: number;
              source?: string;
              code?: unknown;
            }>;
            only?: string;
          },
        ): unknown;
      },
    ): IDisposable;
    registerCompletionItemProvider(
      lang: string,
      provider: {
        triggerCharacters?: string[];
        provideCompletionItems(
          model: editor.ITextModel,
          position: Position,
          context: { triggerKind?: number; triggerCharacter?: string },
        ): unknown;
        resolveCompletionItem?(item: languages.CompletionItem): unknown;
      },
    ): IDisposable;
    registerDefinitionProvider(lang: string, provider: unknown): IDisposable;
    registerDocumentFormattingEditProvider(
      lang: string,
      provider: {
        displayName?: string;
        provideDocumentFormattingEdits(
          model: editor.ITextModel,
          options: { tabSize: number; insertSpaces: boolean },
        ): unknown;
      },
    ): IDisposable;
    registerDocumentHighlightProvider(
      lang: string,
      provider: {
        provideDocumentHighlights(model: editor.ITextModel, position: Position): unknown;
      },
    ): IDisposable;
    registerDocumentSymbolProvider(
      lang: string,
      provider: { provideDocumentSymbols(model: editor.ITextModel): unknown },
    ): IDisposable;
    registerHoverProvider(
      lang: string,
      provider: { provideHover(model: editor.ITextModel, position: Position): unknown },
    ): IDisposable;
    registerImplementationProvider(lang: string, provider: unknown): IDisposable;
    registerInlineCompletionsProvider(
      lang: string,
      provider: {
        provideInlineCompletions(
          model: editor.ITextModel,
          position: Position,
          context: { triggerKind: number },
          token: { isCancellationRequested: boolean },
        ): unknown;
        freeInlineCompletions?: (completions: unknown) => void;
        disposeInlineCompletions?: (completions: unknown) => void;
      },
    ): IDisposable;
    registerReferenceProvider(
      lang: string,
      provider: {
        provideReferences(
          model: editor.ITextModel,
          position: Position,
          context: { includeDeclaration: boolean },
        ): unknown;
      },
    ): IDisposable;
    registerRenameProvider(
      lang: string,
      provider: {
        provideRenameEdits(model: editor.ITextModel, position: Position, newName: string): unknown;
        resolveRenameLocation?: unknown;
      },
    ): IDisposable;
    registerSignatureHelpProvider(
      lang: string,
      provider: {
        signatureHelpTriggerCharacters?: string[];
        signatureHelpRetriggerCharacters?: string[];
        provideSignatureHelp(model: editor.ITextModel, position: Position): unknown;
      },
    ): IDisposable;
    registerTypeDefinitionProvider(lang: string, provider: unknown): IDisposable;
  };
}
