import type { RecapTelemetryRpc } from "../controllers/recap-telemetry-loader.js";
import type { ThreadRpc } from "../transport/thread-stream-client.js";

export const MONTH_ROW_LIMIT = 500;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

// The recap uses the browser's local calendar, not the gateway host's timezone.
export function monthQuery(month: string, now = new Date(Date.now())) {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5));
  const lastDay = new Date(year, monthNumber, 0).getDate();
  const minutes = -now.getTimezoneOffset();
  const hours = Math.floor(Math.abs(minutes) / 60);
  const remainder = Math.abs(minutes) % 60;
  const offset = remainder ? hours + ":" + String(remainder).padStart(2, "0") : String(hours);
  return {
    startDate: month + "-01",
    endDate: month + "-" + lastDay,
    mode: "specific",
    utcOffset: "UTC" + (minutes < 0 ? "-" : "+") + offset,
    groupBy: "family",
    limit: MONTH_ROW_LIMIT,
  };
}

function usageFields(value: unknown) {
  const usage = record(value);
  return { ...usage, costUsd: usage.costUsd ?? usage.totalCost ?? usage.cost };
}

/** Adapt the loader's refresh scope at the live RPC boundary. Session keys
 * invalidate its cache but are not accepted filters for the gateway list RPC. */
export function monthlyUsageRpc(rpc: ThreadRpc): RecapTelemetryRpc {
  return {
    async request(method, params = {}) {
      if (method !== "sessions.usage" || typeof params.month !== "string") {
        return rpc.request(method, params);
      }
      const query = monthQuery(params.month);
      const response = record(await rpc.request(method, query));
      if (!Array.isArray(response.sessions)) {
        throw new Error("无法读取月度用量");
      }
      if (response.sessions.length >= MONTH_ROW_LIMIT && !response.totals) {
        throw new Error("月度汇总缺失");
      }
      const latency = record(record(response.aggregates).latency);
      return {
        ...response,
        sessions: response.sessions.map((item: unknown) => {
          const row = record(item);
          return { ...usageFields(row.usage ?? row), key: row.key ?? row.sessionKey };
        }),
        totals: response.totals ? usageFields(response.totals) : undefined,
        latency: response.latency ?? (typeof latency.count === "number" ? {
          sampleCount: latency.count,
          avgTotalMs: latency.avgMs,
          p95TotalMs: latency.p95Ms,
        } : undefined),
      };
    },
  };
}
