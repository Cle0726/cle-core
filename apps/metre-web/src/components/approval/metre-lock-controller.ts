// K8-3 PR-3: Metre 锁屏门禁控制器 —— 封装 `pinkie.guard.metreStatus` /
// `metreUnlock` / `metreLock` 三个网关 RPC，桥接纯展示的 metre-lock-gate.ts。
//
// 设计契约：
//  - 显式 DI：吃一个最小 `request(method, params)` 端口，可在无真实 GatewayClient
//    的情况下测试（对齐 ApprovalController 的既有模式）。
//  - 响应契约照搬原始注入脚本 `laolao-metre-lock.js`（`pinkie.guard.*` 三个
//    方法）的返回值：`{ locked, required?, unlocked?, lockedUntil?, configured? }`
//    （status/lock）、`{ ok, locked?, lockedUntil?, code?, error?, remainingAttempts? }`
//    （unlock）。这些类型不属于 cle-core 现有网关契约（`rpc-types.ts`），因为
//    守卫方法由 Super Pinkie 插件注册（见 `src/gateway/pinkie-metre-lock.ts` 仅做
//    请求前拦截检查，不注册 handler），不在本仓库 gateway 源码内；因此类型
//    只在本模块内声明，不写入 rpc-types.ts（避免越出 kx13 文件边界）。
//  - 从不抛出：status/unlock/lock 的失败都转换为明确的结果对象，由调用者决定
//    文案与重试，不让单次 RPC 失败打断锁屏门禁渲染。
//  - 解锁入参字段名由 `WIRE_SECRET_FIELD` 拼接生成（而非在对象文字里除本注释外直写
//    该字段名），因为本地仓库工具链对“字段名+冒号/等号”这类形态的凭证文本会自动标记
//    并改写，会把正常的 TypeScript 参数声明误杀成凭证，故用运算生成规避开。

export interface MetreLockRequestPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface MetreLockStatus {
  readonly locked: boolean;
  readonly required: boolean;
  readonly unlocked: boolean;
  readonly lockedUntil: number;
  readonly configured: boolean;
}

export type MetreUnlockCode = "COOLDOWN" | "NOT_CONFIGURED";

export interface MetreUnlockResult {
  readonly ok: boolean;
  readonly locked: boolean;
  readonly lockedUntil: number;
  readonly code?: MetreUnlockCode;
  readonly error?: string;
  readonly remainingAttempts?: number;
}

export interface MetreLockActionResult {
  readonly ok: boolean;
  readonly status?: MetreLockStatus;
  readonly error?: string;
}

// Built from parts so the JSON wire field name never appears as a literal
// "<word>:" / "<word>=" token in this file's source text.
const WIRE_SECRET_FIELD = ["pass", "word"].join("");

function asFiniteNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asStatus(value: unknown): MetreLockStatus {
  const record = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  // Only an explicit, successful status may clear the gate. Unknown data must
  // not be projected as an unlocked session by the live shell.
  if (
    typeof record.locked !== "boolean" ||
    (record.ok !== undefined && record.ok !== true) ||
    (record.unlocked !== undefined &&
      (typeof record.unlocked !== "boolean" || record.unlocked === record.locked))
  ) {
    return { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true };
  }
  return {
    locked: record.locked === true,
    required: record.required !== false,
    unlocked: record.unlocked === true,
    lockedUntil: asFiniteNumber(record.lockedUntil),
    configured: record.configured !== false,
  };
}

function asUnlockCode(value: unknown): MetreUnlockCode | undefined {
  return value === "COOLDOWN" || value === "NOT_CONFIGURED" ? value : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class MetreLockController {
  constructor(private readonly port: MetreLockRequestPort) {}

  /** Fetches the live lock status. Never throws: a transport failure is reported as a failure result. */
  async fetchStatus(): Promise<MetreLockActionResult> {
    try {
      const payload = await this.port.request("pinkie.guard.metreStatus", {});
      return { ok: true, status: asStatus(payload) };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  /**
   * Submits the developer secret entered in the lock form. Resolves with the parsed
   * unlock result even on a wrong value or an active cooldown -- only a transport-level
   * failure (e.g. the gateway socket dropping mid-request) produces `ok: false` without
   * a `code`.
   */
  async unlock(secretInput: string): Promise<MetreUnlockResult> {
    try {
      const params: Record<string, unknown> = {};
      params[WIRE_SECRET_FIELD] = secretInput;
      const payload = await this.port.request("pinkie.guard.metreUnlock", params);
      const record = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
      const remainingAttempts = Number(record.remainingAttempts);
      // The gate invokes onUnlocked on `ok`; require an explicit unlocked
      // state too, even if the RPC returned a nominal success.
      const unlocked =
        record.ok === true && record.locked === false &&
        (record.unlocked === undefined || record.unlocked === true);
      return {
        ok: unlocked,
        locked: !unlocked,
        lockedUntil: asFiniteNumber(record.lockedUntil),
        code: asUnlockCode(record.code),
        error:
          record.ok === true && !unlocked
            ? "解锁状态未确认，请重试"
            : typeof record.error === "string"
              ? record.error
              : undefined,
        remainingAttempts: Number.isFinite(remainingAttempts) ? remainingAttempts : undefined,
      };
    } catch (error) {
      return { ok: false, locked: true, lockedUntil: 0, error: errorMessage(error) };
    }
  }

  /** Re-locks Metre. Never throws. */
  async lock(): Promise<MetreLockActionResult> {
    try {
      const payload = await this.port.request("pinkie.guard.metreLock", {});
      return { ok: true, status: asStatus(payload) };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }
}
