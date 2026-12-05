// Stand-in for the `@deepseek-ai/dsh-llm`, `./contracts.ts` and
// `./presentation.ts` imports of the vendored dsh-tools schema sources.
// Written for C.le.; not vendored. The vendored files only need the
// `HarnessError` value and a handful of type names.
export { HarnessError } from "../dsh-error/index.ts";

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; [key: string]: unknown }
  | { type: string; [key: string]: unknown };

export type ToolSchema = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  deferLoading?: true;
};

export type ToolExecution = Record<string, unknown>;
export type ToolExecutionResult = Record<string, unknown>;
export type ToolRunContext = Record<string, unknown> & { signal: AbortSignal };
export type ToolResult = { content: ContentBlock[]; isError: boolean; meta?: unknown };
export type ToolCallView = unknown;
export type ToolResultView = unknown;
export type ToolDefinition = ToolSchema & {
  output: {
    schema: unknown;
    render(args: unknown, value: unknown): ContentBlock[];
    presentationMeta?(args: unknown, value: unknown): unknown;
  };
  execute(args: unknown, exec: ToolRunContext): Promise<unknown>;
  timeoutMs?: number;
  [key: string]: unknown;
};
