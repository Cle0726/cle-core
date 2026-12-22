import type { MetreAppModel } from "../components/metre-app.js";
import type { AllSessionsUsageStat } from "../components/panes/metre-all-sessions-board.js";

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// sessions.usage returns an envelope even for a single key. Its aggregate totals
// may include other sessions and must never be substituted for the selected row.
function readRow(payload: unknown, key: string): AllSessionsUsageStat | null {
  if (!payload || typeof payload !== "object" || !("sessions" in payload) || !Array.isArray(payload.sessions)) {
    throw new Error("Invalid usage response");
  }
  const usage = payload.sessions.find((row) => row?.key === key)?.usage;
  if (usage == null) {
    return null;
  }
  const { input, output, totalTokens, totalCost } = usage;
  if (!isCount(input) || !isCount(output) || !isCount(totalTokens)) {
    throw new Error("Invalid session usage");
  }
  return { inputTokens: input, outputTokens: output, totalTokens, costUsd: isCount(totalCost) ? totalCost : null };
}

export class AllSessionsUsage {
  private rpc: MetreAppModel["rpc"] = null;
  private pending = new Map<string, symbol>();
  private fetchedAt = new Map<string, number>();
  rows = new Map<string, AllSessionsUsageStat>();
  errors = new Map<string, string>();

  get loading(): ReadonlySet<string> {
    return new Set(this.pending.keys());
  }

  sync(model: MetreAppModel | null): void {
    const rpc = model?.connection === "connected" && !model.locked && !model.lockStatus?.locked &&
      !model.onExpandAllSessionsUsage ? model.rpc : null;
    if (this.rpc !== rpc) {
      this.rpc = rpc;
      this.pending.clear();
      this.fetchedAt.clear();
      this.rows = new Map();
      this.errors = new Map();
    }
    if (!rpc || !model || !(this.pending.size || this.fetchedAt.size || this.errors.size)) {
      return;
    }
    const keys = new Set(model.sessions.map((row) => row.key));
    for (const key of [...this.pending.keys(), ...this.fetchedAt.keys(), ...this.errors.keys()]) {
      if (!keys.has(key)) {
        this.pending.delete(key);
        this.fetchedAt.delete(key);
        this.rows.delete(key);
        this.errors.delete(key);
      }
    }
  }

  async expand(model: MetreAppModel, key: string, repaint: () => void): Promise<void> {
    this.sync(model);
    const rpc = this.rpc;
    if (!rpc || !key.trim() || !model.sessions.some((row) => row.key === key) || this.pending.has(key)) {
      return;
    }
    const last = this.fetchedAt.get(key);
    if (last !== undefined && Date.now() - last < 15_000) {
      return;
    }
    const token = Symbol();
    this.pending.set(key, token);
    this.errors.delete(key);
    repaint();
    try {
      const payload = await rpc.request("sessions.usage", { key });
      if (this.pending.get(key) !== token) {
        return;
      }
      const row = readRow(payload, key);
      this.rows = new Map(this.rows);
      if (row) {
        this.rows.set(key, row);
      } else {
        this.rows.delete(key);
      }
      this.fetchedAt.set(key, Date.now());
    } catch {
      if (this.pending.get(key) === token) {
        this.errors = new Map(this.errors).set(key, "读取用量失败，请收起后重新展开");
      }
    } finally {
      if (this.pending.get(key) === token) {
        this.pending.delete(key);
        repaint();
      }
    }
  }
}
