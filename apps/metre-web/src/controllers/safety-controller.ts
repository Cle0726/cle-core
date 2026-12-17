// K8-3 装配层：metre-app.ts 终极合龙前的 100% 零碰撞控制器封装。整合已合入
// gh/main 的 approval/（审批队列/Modal + ask_user + metre-lock-gate）、
// permissions/（baseHash 重试 + 允许清单）、toast/、settings/（默认 OFF
// 灰度契约）与 a11y/（FocusManager + 8 层 ShortcutRouter），导出一个统一纯
// 状态控制器 SafetyAndA11yController：锁屏态硬阻断所有低层快捷键与预览
// 泄露、统一审批/提问/放手策略状态。
//
// 设计契约：
//  - 严格目录隔离：仅新增本文件与同目录测试文件，不建 controllers/index.ts
//    （防跨线冲突），不碰 metre-app.ts、各 components/ 源码或旧 Control UI。
//  - 只引用已在 gh/main 合入的模块（approval-controller.ts /
//    metre-lock-controller.ts / approval-queue-store.ts / perm-policy.ts /
//    allowlist-store.ts / toast-queue-store.ts / settings-store.ts /
//    a11y/index.ts），不重复造轮子、不新增这些模块自己的逻辑。FloatingAnchor
//    是纯 DOM 几何定位助手，与「状态」无关，本控制器不引用它。
//  - 零裸 window./document.、零 !important、零第三方品牌词、纯中文文案。
//  - 锁屏态（MetreLockStatus.locked === true）下：
//      * 构造时注册的 "lock-or-modal" ShortcutRouter 层优先级最高（仅次于
//        ime），isActive() 直接读当前锁屏态；一旦激活，handle() 对任何动作
//        都返回 true——硬阻断，直接吞掉事件，不下传给任何更低优先级层；
//      * 对外的 `toasts` 投影经 redactToastQueueForLock 脱敏，不泄露正文；
//      * 审批队列仍可拉取用于计数，但本模块不做内容脱敏（approval-queue-store
//        本身没有脱敏投影，是否渲染文本由调用方按 isLocked 自行决定）。
//  - 从不抛出：所有异步动作的失败都转换为明确的结果对象，由调用方决定文案与
//    重试,不让单次失败打断整个安全/无障碍装配层。

import {
  ApprovalController,
  type ApprovalActionResult,
  type ApprovalRequestPort,
} from "../components/approval/approval-controller.js";
import type { ApprovalQueue } from "../components/approval/approval-queue-store.js";
import {
  MetreLockController,
  type MetreLockActionResult,
  type MetreLockRequestPort,
  type MetreLockStatus,
  type MetreUnlockResult,
} from "../components/approval/metre-lock-controller.js";
import {
  addAllowlistEntry,
  entriesOf,
  allowlistLevelNote,
  removeAllowlistEntry,
  type AddOutcome,
} from "../components/permissions/allowlist-store.js";
import {
  availableRuntimeModes,
  isRuntimeModeAllowed,
  loadApprovalLevel,
  runtimeModeCapNote,
  setApprovalLevel,
  type AllowlistEntry,
  type ApprovalLevelId,
  type ExecApprovalsGateway,
  type RuntimeModeDef,
  type RuntimeModeId,
  type RuntimePolicy,
} from "../components/permissions/perm-policy.js";
import {
  EMPTY_TOAST_QUEUE_STATE,
  dismissToast,
  enqueueToast,
  expireToasts,
  pauseToast,
  redactToastQueueForLock,
  remainingMs,
  resumeToast,
  type EnqueueToastParams,
  type ToastQueueState,
} from "../components/toast/toast-queue-store.js";
import {
  DEFAULT_METRE_SETTINGS,
  parseMetreSettings,
  revertToLegacyInterface,
  serializeMetreSettings,
  withHighContrast,
  withNewMetreWebEnabled,
  withReducedMotion,
  withSendKey,
  type MetreSettingsState,
  type SendKeyPreference,
} from "../components/settings/settings-store.js";
import {
  FocusManager,
  ShortcutRouter,
  type FocusLayer,
  type FocusLayerHandle,
} from "../a11y/index.js";

export interface SafetyControllerPorts {
  readonly lockPort: MetreLockRequestPort;
  readonly approvalPort: ApprovalRequestPort;
  readonly approvalThreadId: string;
  readonly execApprovalsGateway: ExecApprovalsGateway;
  readonly runtimePolicy: RuntimePolicy;
}

const EMPTY_APPROVAL_QUEUE: ApprovalQueue = Object.freeze({ primary: null, queued: Object.freeze([]) });

/**
 * 统一的安全/无障碍装配控制器：把已合入的审批、放手程度/允许清单、Toast、
 * 设置与焦点/快捷键仲裁模块组合成 metre-app.ts 未来可以直接消费的单一入口。
 * 本身不渲染任何 DOM，只持有纯状态投影 + 对网关端口的显式 DI。
 */
export class SafetyAndA11yController {
  private readonly lockController: MetreLockController;
  private readonly approvalController: ApprovalController;
  private readonly focusManager = new FocusManager();
  private readonly shortcutRouter: ShortcutRouter;
  private readonly unregisterLockLayer: () => void;

  private lockStatus: MetreLockStatus | null = null;
  private approvalQueueState: ApprovalQueue = EMPTY_APPROVAL_QUEUE;
  private approvalLevelState: ApprovalLevelId | "custom" | null = null;
  private toastState: ToastQueueState = EMPTY_TOAST_QUEUE_STATE;
  private settingsState: MetreSettingsState = DEFAULT_METRE_SETTINGS;

  constructor(
    private readonly ports: SafetyControllerPorts,
    router: ShortcutRouter = new ShortcutRouter(),
  ) {
    this.lockController = new MetreLockController(ports.lockPort);
    this.approvalController = new ApprovalController(
      ports.approvalPort,
      ports.approvalThreadId,
      ports.execApprovalsGateway,
    );
    this.shortcutRouter = router;
    // 锁屏层优先级仅次于 ime，一旦激活对任何动作都 handle() -> true：硬阻断，
    // 不是「不处理」而是直接吞掉事件，绝不下传给更低优先级层。
    this.unregisterLockLayer = this.shortcutRouter.registerLayer({
      id: "lock-or-modal",
      isActive: () => this.isLocked,
      handle: () => true,
    });
  }

  get router(): ShortcutRouter {
    return this.shortcutRouter;
  }

  get focus(): FocusManager {
    return this.focusManager;
  }

  get isLocked(): boolean {
    return this.lockStatus?.locked === true;
  }

  get lock(): MetreLockStatus | null {
    return this.lockStatus;
  }

  // ---------- Metre 锁屏门禁 ----------

  // 只按成功回包的发起顺序推进，后发请求失败时仍接收在途锁屏结果。
  private lockSequence = 0;
  private appliedLockSequence = 0;

  /** 拉取最新锁屏状态；成功时同步内部状态（驱动 isLocked / 锁屏层 isActive()）。 */
  async refreshLockStatus(): Promise<MetreLockActionResult> {
    const seq = ++this.lockSequence;
    const result = await this.lockController.fetchStatus();
    if (seq > this.appliedLockSequence && result.ok && result.status) {
      this.appliedLockSequence = seq;
      this.lockStatus = result.status;
    }
    return result;
  }

  /** 提交解锁口令；无论对错都解析出合法结果，只有传输层失败才不更新状态。 */
  async unlock(secretInput: string): Promise<MetreUnlockResult> {
    const seq = ++this.lockSequence;
    const result = await this.lockController.unlock(secretInput);
    if (seq > this.appliedLockSequence && result.ok) {
      this.appliedLockSequence = seq;
      this.lockStatus = {
        locked: result.locked,
        required: this.lockStatus?.required ?? true,
        unlocked: !result.locked,
        lockedUntil: result.lockedUntil,
        configured: this.lockStatus?.configured ?? true,
      };
    }
    return result;
  }

  /** 重新锁屏。 */
  async relock(): Promise<MetreLockActionResult> {
    const seq = ++this.lockSequence;
    const result = await this.lockController.lock();
    if (seq > this.appliedLockSequence && result.ok && result.status) {
      this.appliedLockSequence = seq;
      this.lockStatus = result.status;
    }
    return result;
  }

  // ---------- 审批队列（thread.pending.*） ----------

  get approvalQueue(): ApprovalQueue {
    return this.approvalQueueState;
  }

  async refreshApprovalQueue(): Promise<ApprovalQueue> {
    this.approvalQueueState = await this.approvalController.refresh();
    return this.approvalQueueState;
  }

  async resolveApproval(
    requestId: string,
    resolution: unknown,
    options: { readonly descendant?: boolean } = {},
  ): Promise<ApprovalActionResult> {
    return this.approvalController.resolve(requestId, resolution, options);
  }

  async cancelApproval(
    requestId: string,
    reason?: string,
    options: { readonly descendant?: boolean } = {},
  ): Promise<ApprovalActionResult> {
    return this.approvalController.cancel(requestId, reason, options);
  }

  // ---------- 放手程度 / 允许清单 ----------

  get approvalLevel(): ApprovalLevelId | "custom" | null {
    return this.approvalLevelState;
  }

  async loadApprovalLevel(): Promise<ApprovalLevelId | "custom"> {
    this.approvalLevelState = await loadApprovalLevel(this.ports.execApprovalsGateway);
    return this.approvalLevelState;
  }

  async setApprovalLevel(levelId: ApprovalLevelId): Promise<ApprovalLevelId> {
    this.approvalLevelState = await setApprovalLevel(this.ports.execApprovalsGateway, levelId);
    return this.approvalLevelState;
  }

  /** 外部引擎实际可选的放手程度（已按 maxRuntimeMode 封顶）。 */
  get availableRuntimeModes(): RuntimeModeDef[] {
    return availableRuntimeModes(this.ports.runtimePolicy);
  }

  isRuntimeModeAllowed(modeId: RuntimeModeId): boolean {
    return isRuntimeModeAllowed(this.ports.runtimePolicy, modeId);
  }

  get runtimeModeCapNote(): string {
    return runtimeModeCapNote(this.ports.runtimePolicy);
  }

  async allowlistEntries(): Promise<AllowlistEntry[]> {
    const snapshot = await this.ports.execApprovalsGateway.get();
    return entriesOf(snapshot.file);
  }

  async allowlistLevelNote(): Promise<string> {
    const snapshot = await this.ports.execApprovalsGateway.get();
    return allowlistLevelNote(snapshot.file);
  }

  async addAllowlistEntry(pattern: string, options: { confirmed?: boolean } = {}): Promise<AddOutcome> {
    return addAllowlistEntry(this.ports.execApprovalsGateway, pattern, options);
  }

  async removeAllowlistEntry(entry: Pick<AllowlistEntry, "id" | "pattern">): Promise<void> {
    return removeAllowlistEntry(this.ports.execApprovalsGateway, entry);
  }

  // ---------- Toast（锁屏态自动脱敏） ----------

  /** 对外投影：锁屏态下正文/动作文案已脱敏，结构字段不变（倒计时/动画照常工作）。 */
  get toasts(): ToastQueueState {
    return this.isLocked ? redactToastQueueForLock(this.toastState) : this.toastState;
  }

  enqueueToast(params: EnqueueToastParams, now: number): ToastQueueState {
    this.toastState = enqueueToast(this.toastState, params, now);
    return this.toasts;
  }

  dismissToast(id: string): ToastQueueState {
    this.toastState = dismissToast(this.toastState, id);
    return this.toasts;
  }

  expireToasts(now: number): ToastQueueState {
    this.toastState = expireToasts(this.toastState, now);
    return this.toasts;
  }

  pauseToast(id: string, now: number): ToastQueueState {
    this.toastState = pauseToast(this.toastState, id, now);
    return this.toasts;
  }

  resumeToast(id: string, now: number): ToastQueueState {
    this.toastState = resumeToast(this.toastState, id, now);
    return this.toasts;
  }

  /** 剩余毫秒数永远按未脱敏的真实队列计算，不受锁屏投影影响（动画/倒计时精度）。 */
  remainingToastMs(id: string, now: number): number {
    return remainingMs(this.toastState, id, now);
  }

  // ---------- 设置（含默认 OFF 灰度契约） ----------

  get settings(): MetreSettingsState {
    return this.settingsState;
  }

  loadSettings(candidate: unknown): MetreSettingsState {
    this.settingsState = parseMetreSettings(candidate);
    return this.settingsState;
  }

  setSendKey(sendKey: SendKeyPreference): MetreSettingsState {
    this.settingsState = withSendKey(this.settingsState, sendKey);
    return this.settingsState;
  }

  setHighContrast(enabled: boolean): MetreSettingsState {
    this.settingsState = withHighContrast(this.settingsState, enabled);
    return this.settingsState;
  }

  setReducedMotion(enabled: boolean): MetreSettingsState {
    this.settingsState = withReducedMotion(this.settingsState, enabled);
    return this.settingsState;
  }

  setNewMetreWebEnabled(enabled: boolean): MetreSettingsState {
    this.settingsState = withNewMetreWebEnabled(this.settingsState, enabled);
    return this.settingsState;
  }

  /** 一键回退：只关灰度开关，绝不连带清掉发送键/对比度/动态效果等其它偏好。 */
  revertToLegacyInterface(): MetreSettingsState {
    this.settingsState = revertToLegacyInterface(this.settingsState);
    return this.settingsState;
  }

  serializeSettings(): string {
    return serializeMetreSettings(this.settingsState);
  }

  // ---------- 焦点栈（委托给 FocusManager） ----------

  pushFocusLayer(layer: FocusLayer): FocusLayerHandle {
    return this.focusManager.pushLayer(layer);
  }

  dismissTopFocusLayer(): boolean {
    return this.focusManager.popTopLayer();
  }

  dismissAllFocusLayers(): void {
    this.focusManager.dismissAll();
  }

  /** 释放本控制器注册的锁屏快捷键层与所有焦点层；供持有者卸载时调用。 */
  dispose(): void {
    this.unregisterLockLayer();
    this.focusManager.dismissAll();
  }
}
