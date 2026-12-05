// Loads one installed, user-approved plugin into its own embedded Cordis
// root and exposes the tools it registers. Each plugin gets a separate root so
// its services (credentials, data folder) and failures stay its own.
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inspectPluginPackage } from "./inspect.js";
import { writeModuleShims } from "./modules.js";
import { CORDIS_BUILTIN_SERVICES, describeRefusedService, isAllowedService } from "./policy.js";
import {
  callScope,
  CompatCredentialsService,
  CompatFsService,
  CompatToolsService,
  CompatWebService,
  type CredentialStore,
  type DshToolDefinition,
} from "./services.js";
import { Context, Inject } from "./vendor/cordis/index.js";
import { validateJsonSchemaValue } from "./vendor/dsh-tools/json-schema.js";
import { deepFreeze, snapshotJsonValue } from "./vendor/dsh-util-values/index.js";

export const DEFAULT_LOAD_TIMEOUT_MS = 15_000;
export const DEFAULT_CALL_TIMEOUT_MS = 120_000;
const MAX_RESULT_CHARS = 100_000;

export class PluginRefusedError extends Error {
  constructor(
    readonly pluginId: string,
    readonly reasons: string[],
  ) {
    super(`社区插件 ${pluginId} 不受支持：${reasons.join("；")}`);
  }
}

export type ToolCallOutcome =
  | { ok: true; text: string; value: unknown }
  | { ok: false; text: string; code: string };

export type LoadedTool = {
  pluginId: string;
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  call(
    args: unknown,
    options?: { signal?: AbortSignal; workspaceDir?: string },
  ): Promise<ToolCallOutcome>;
};

export type LoadedPlugin = {
  id: string;
  listTools(): LoadedTool[];
  dispose(): Promise<void>;
};

export type LoadPluginParams = {
  id: string;
  dir: string;
  dataDir: string;
  credentials: CredentialStore;
  config?: Record<string, unknown>;
  timeoutMs?: number;
};

type PluginObject = { inject?: unknown; apply?: unknown; name?: unknown };

function pickPlugin(
  mod: Record<string, unknown>,
): PluginObject | ((...args: unknown[]) => unknown) | undefined {
  const isPlugin = (value: unknown) =>
    typeof value === "function" ||
    (value !== null &&
      typeof value === "object" &&
      typeof (value as PluginObject).apply === "function");
  if (typeof mod.apply === "function") {
    return mod as PluginObject;
  }
  return isPlugin(mod.default) ? (mod.default as PluginObject) : undefined;
}

function withTimeout<T>(promise: PromiseLike<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

function renderBlocks(blocks: unknown): string {
  if (!Array.isArray(blocks)) {
    return "";
  }
  const text = blocks
    .map((block) => {
      const b = block as { type?: unknown; text?: unknown };
      if (b?.type === "text" && typeof b.text === "string") {
        return b.text;
      }
      return `[${String(b?.type ?? "未知")} 内容，兼容层只转交文字]`;
    })
    .join("\n");
  return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n…（已截断）` : text;
}

function adaptTool(pluginId: string, definition: DshToolDefinition): LoadedTool {
  return {
    pluginId,
    name: definition.name,
    description: typeof definition.description === "string" ? definition.description : "",
    parameters:
      definition.parameters && typeof definition.parameters === "object"
        ? definition.parameters
        : { type: "object", properties: {} },
    async call(rawArgs, options = {}) {
      const snapshot = snapshotJsonValue(rawArgs ?? {});
      if (snapshot === undefined) {
        return { ok: false, code: "INVALID_ARGS", text: "参数必须是纯 JSON 数据。" };
      }
      const args = deepFreeze(snapshot);
      const timeout = AbortSignal.timeout(definition.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      const callId = `cle-${randomUUID()}`;
      const exec = {
        callId,
        rootCallId: callId,
        name: definition.name,
        arguments: args,
        signal,
        token: Symbol("tool-execution"),
        deferContext() {},
        concludeTurn() {},
      };
      try {
        signal.throwIfAborted();
        // Same-process code cannot be killed; stop waiting once the call is
        // cancelled or past its deadline even if the tool ignores `signal`.
        let onAbort: (() => void) | undefined;
        const aborted = new Promise<never>((_, reject) => {
          onAbort = () => reject(signal.reason);
          signal.addEventListener("abort", onAbort, { once: true });
        });
        const running = callScope.run({ workspaceDir: options.workspaceDir }, () =>
          definition.execute(args, exec),
        );
        running.catch(() => undefined);
        let value: unknown;
        try {
          value = await Promise.race([running, aborted]);
        } finally {
          signal.removeEventListener("abort", onAbort!);
        }
        const violations = validateJsonSchemaValue(
          definition.output.schema as never,
          value,
          "value",
        );
        if (violations.length > 0) {
          return {
            ok: false,
            code: "INVALID_OUTPUT",
            text: `工具返回值不符合它自己声明的格式：${violations.slice(0, 5).join("；")}`,
          };
        }
        return { ok: true, value, text: renderBlocks(definition.output.render(args, value)) };
      } catch (error) {
        const aborted = signal.aborted;
        const message = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          code: aborted ? "ABORTED" : ((error as { code?: string })?.code ?? "TOOL_ERROR"),
          text: aborted ? "工具调用超时或被取消。" : `工具出错：${message}`,
        };
      }
    },
  };
}

export async function loadPlugin(params: LoadPluginParams): Promise<LoadedPlugin> {
  const inspection = await inspectPluginPackage(params.dir);
  if (!inspection.supported) {
    throw new PluginRefusedError(params.id, inspection.refusals);
  }
  await writeModuleShims(params.dir);
  const mod = (await import(pathToFileURL(path.join(params.dir, inspection.entry)).href)) as Record<
    string,
    unknown
  >;
  const plugin = pickPlugin(mod);
  if (!plugin) {
    throw new PluginRefusedError(params.id, [
      "入口没有导出 Cordis 插件（apply 函数或默认导出的插件）。",
    ]);
  }
  const injected = Object.keys(Inject.resolve((plugin as PluginObject).inject as never));
  const refused = injected.filter(
    (name) =>
      !isAllowedService(name) && !(CORDIS_BUILTIN_SERVICES as readonly string[]).includes(name),
  );
  if (refused.length > 0) {
    throw new PluginRefusedError(params.id, refused.map(describeRefusedService));
  }
  const declared = new Set([...injected, ...inspection.requiredServices]);

  // Only declared services are provided, so undeclared use fails as in dsh.
  const root = new Context();
  await root.plugin(CompatToolsService);
  if (declared.has("credentials")) {
    await root.plugin(CompatCredentialsService, { store: params.credentials });
  }
  if (declared.has("fs")) {
    await root.plugin(CompatFsService, { dataDir: params.dataDir });
  }
  if (declared.has("web")) {
    await root.plugin(CompatWebService);
  }
  const tools = (root as unknown as { tools: CompatToolsService | undefined }).tools;
  if (!tools) {
    throw new Error("兼容层的工具服务没有启动。");
  }
  const fiber = root.plugin(plugin as never, (params.config ?? {}) as never);
  try {
    await withTimeout(
      fiber,
      params.timeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS,
      `插件 ${params.id} 启动超时（${(params.timeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS) / 1000} 秒）。`,
    );
  } catch (error) {
    await Promise.resolve(fiber.dispose()).catch(() => {});
    throw error;
  }
  const fiberError = (fiber as unknown as { _error?: unknown })._error;
  if (fiberError) {
    await Promise.resolve(fiber.dispose()).catch(() => {});
    throw fiberError instanceof Error ? fiberError : new Error(String(fiberError));
  }
  return {
    id: params.id,
    listTools: () =>
      [...tools.registered.values()].map((definition) => adaptTool(params.id, definition)),
    async dispose() {
      await fiber.dispose();
    },
  };
}
