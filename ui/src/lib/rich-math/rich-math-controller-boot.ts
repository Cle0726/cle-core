/**
 * K6-19d rich-math-controller boot: exposes `createRichMathController` and
 * related helpers from `rich-math-controller.ts` on
 * `window.Pinkie.richMathController`.
 *
 * Pure factory registration: no DOM access, no network/renderer load at boot,
 * and non-destructive when `window.Pinkie.richMathController` is already owned.
 */
import {
  createRichMathController,
  type KatexRenderer,
  type MermaidRenderer,
  type RichMathControllerApi,
  type RichMathControllerOptions,
} from "./rich-math-controller.ts";

export type RichMathControllerTarget = Record<string, unknown>;

export interface RichMathControllerBootApi {
  readonly createController: (options: RichMathControllerOptions) => RichMathControllerApi;
  readonly createGlobalController: (
    callbacks?: Omit<RichMathControllerOptions, "loadMermaid" | "loadKatex">,
  ) => RichMathControllerApi;
}

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Installs `Pinkie.richMathController`. Returns null if already owned or invalid. */
export function installRichMathController(
  target: RichMathControllerTarget = globalThis as unknown as RichMathControllerTarget,
): RichMathControllerBootApi | null {
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.richMathController) {
    return null;
  }
  const api: RichMathControllerBootApi = Object.freeze({
    createController: createRichMathController,
    createGlobalController: (callbacks = {}) =>
      createRichMathController({
        ...callbacks,
        loadMermaid: async () => {
          const mod = Reflect.get(target, "mermaid") as MermaidRenderer | undefined;
          if (!mod) {
            throw new Error("流程图渲染器未加载");
          }
          return mod;
        },
        loadKatex: async () => {
          const mod = Reflect.get(target, "katex") as KatexRenderer | undefined;
          if (!mod) {
            throw new Error("公式渲染器未加载");
          }
          return mod;
        },
      }),
  });
  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  if (!Object.isExtensible(pinkie)) {
    return null;
  }
  pinkie.richMathController = api;
  return api;
}
