/**
 * K6-7d deep-think arm/disarm: pure RPC orchestration for the deep-think
 * tier flow, extracted from the Pinkie deep-think injection
 * (ui/injections/laolao-deep-think.js: armSelected / disarmCurrent).
 *
 * No DOM, no CSS, no window.__* globals — mirrors the dependency-injected
 * RPC wrapping already used in run-status-source.ts / run-status-runtime.ts
 * (a caller-supplied `request(method, params)` function, no implicit
 * global gateway lookup). Re-entrant calls to `arm`/`disarm` for the same
 * controller share one in-flight promise, matching the injection's
 * `arming`/`disarming` singleton guards.
 *
 * The button, popup menu, status capsule and background work panel from
 * the injection are not part of this module (see kx12.todo W-K6-DT): this
 * covers only the one piece that has no native Control UI counterpart yet
 * and is safe to migrate ahead of the UI — the arm/disarm RPC calls a
 * future composer control will drive.
 */

export type Request = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export type DeepThinkArmResult = { status: "armed" } | { status: "failed"; reason: string };

export type DeepThinkDisarmResult = { status: "disarmed" } | { status: "failed"; reason: string };

export type DeepThinkArmOptions = {
  request: Request;
  /**
   * Invoked when `chat.abort` itself fails during disarm, mirroring the
   * injection's native-stop-button fallback. Return `true` when the
   * fallback handled the stop; any other return value lets the original
   * `chat.abort` error fail the disarm.
   */
  onAbortFallback?: (sessionKey: string) => boolean | undefined;
};

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Creates a controller that arms a deep-think tier for a session and
 * disarms it again (disarm + chat.abort, with an optional caller-supplied
 * fallback when abort itself fails).
 */
export function createDeepThinkArmController(options: DeepThinkArmOptions) {
  const { request, onAbortFallback } = options;
  let arming: Promise<DeepThinkArmResult> | null = null;
  let disarming: Promise<DeepThinkDisarmResult> | null = null;

  async function arm(sessionKey: string, tierId: string): Promise<DeepThinkArmResult> {
    if (!sessionKey || !tierId) {
      return { status: "failed", reason: "没有选中会话或档位" };
    }
    if (!arming) {
      arming = (async (): Promise<DeepThinkArmResult> => {
        try {
          const result = (await request("pinkie.deepThink.arm", { sessionKey, tier: tierId })) as
            | { armed?: boolean }
            | null
            | undefined;
          if (!result?.armed) {
            return { status: "failed", reason: "思考档位没有挂载成功" };
          }
          return { status: "armed" };
        } catch (error) {
          return { status: "failed", reason: errorMessage(error, "思考服务暂时不可用") };
        }
      })().finally(() => {
        arming = null;
      });
    }
    return arming;
  }

  async function disarm(sessionKey: string): Promise<DeepThinkDisarmResult> {
    if (!sessionKey) {
      return { status: "failed", reason: "没有有效会话" };
    }
    if (!disarming) {
      disarming = (async (): Promise<DeepThinkDisarmResult> => {
        try {
          await request("pinkie.deepThink.disarm", { sessionKey });
        } catch (error) {
          return { status: "failed", reason: errorMessage(error, "档位取消失败") };
        }
        try {
          await request("chat.abort", { sessionKey, preserveSideRuns: false });
        } catch (error) {
          const handled = onAbortFallback?.(sessionKey);
          if (handled !== true) {
            return { status: "failed", reason: errorMessage(error, "停止失败") };
          }
        }
        return { status: "disarmed" };
      })().finally(() => {
        disarming = null;
      });
    }
    return disarming;
  }

  return { arm, disarm };
}
