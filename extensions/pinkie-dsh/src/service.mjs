import { createHash } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { decodeJob, writeDocument } from "./document.mjs";

const uuid = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const runPattern = new RegExp("^" + uuid + "$");
const workerPattern = new RegExp("^agent:[a-zA-Z0-9_-]{1,64}:subagent:pinkie-phone(?:-" + uuid + ")?:work-(" + uuid + ")$", "i");
const digest = value => createHash("sha256").update(value).digest("hex");
const ttl = 24 * 60 * 60 * 1000;

function identity(client, params) {
  const device = client?.connect?.device?.id;
  if (client?.connect?.role !== "operator" || typeof device !== "string" || !device.trim() ||
      typeof params?.runId !== "string" || !runPattern.test(params.runId)) throw new Error("unauthorized");
  // Identity comes from the authenticated connection, not caller-supplied session labels.
  const owner = digest(device);
  return { owner, key: digest(owner + ":" + params.runId), runId: params.runId };
}

export function registerDsh(api, execute = writeDocument) {
  const active = new Map();
  let stopped = false;
  let database;
  const store = () => database ??= api.runtime.state.openSyncKeyedStore({
    namespace: "phone-jobs", maxEntries: 1024, overflowPolicy: "reject-new", defaultTtlMs: ttl,
  });

  function read(key) {
    const live = active.get(key);
    if (live) return live.snapshot;
    const saved = store().lookup(key);
    // After a restart there is no authority to run the payload again.
    if (saved?.status === "running") return { ...saved, status: "interrupted", stage: "interrupted" };
    return saved;
  }

  async function run(key, worker, job) {
    const signal = AbortSignal.any([worker.controller.signal, AbortSignal.timeout(90_000)]);
    const stage = name => { signal.throwIfAborted(); worker.snapshot.stage = name; };
    let result;
    try {
      const root = join(api.runtime.state.resolveStateDir(), "pinkie-dsh");
      const output = await execute({ job, root, signal, stage, complete: params => api.runtime.llm.complete(params) });
      // An atomic save can beat a concurrent stop. Report the actual committed result.
      result = { status: "done", ...output };
    } catch {
      result = { status: worker.controller.signal.aborted ? "stopped" : "failed" };
    }
    // The SDK process and temporary working directory have been released before terminal state.
    const final = { ...worker.snapshot, ...result, stage: result.status, finishedAt: Date.now() };
    try {
      store().register(key, final, { ttlMs: ttl });
    } finally {
      active.delete(key);
    }
  }

  function submit({ key, owner, runId }, params) {
    if (stopped || typeof params.sessionKey !== "string" || workerPattern.exec(params.sessionKey)?.[1] !== runId ||
        Object.keys(params).some(k => !["sessionKey", "runId", "kind", "message"].includes(k))) throw new Error("invalid job");
    const job = decodeJob(params.kind, params.message);
    if (!job) throw new Error("unsupported");
    const fingerprint = digest(JSON.stringify([params.sessionKey, params.kind, params.message]));
    const prior = read(key);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new Error("collision");
      return prior;
    }
    if (active.size >= 2 || [...active.values()].some(w => w.owner === owner)) throw new Error("busy");
    const snapshot = { runId, fingerprint, status: "running", stage: "starting", startedAt: Date.now() };
    // Durable reservation precedes all billable work. Never persist the original task or page.
    if (!store().registerIfAbsent(key, snapshot, { ttlMs: ttl })) throw new Error("reserved");
    const worker = { owner, snapshot, controller: new AbortController() };
    active.set(key, worker);
    worker.finished = run(key, worker, job).catch(() => api.logger?.warn?.("DSH receipt store unavailable"));
    return snapshot;
  }

  async function dispatch(name, client, params) {
    const id = identity(client, params);
    const { key, runId } = id;
    if (name !== "submit" && Object.keys(params).some(k => k !== "runId")) throw new Error("invalid params");
    let row = name === "submit" ? submit(id, params) : read(key);
    if (!row) return { runId, status: "unknown" };
    const worker = active.get(key);
    if (name === "cancel" && worker) {
      worker.snapshot.stage = "stopping";
      worker.controller.abort();
    }
    if (name === "status" && worker) {
      await Promise.race([worker.finished, delay(1800, undefined, { ref: false })]);
      row = read(key);
    }
    if (name === "ack" && !worker && row.status !== "acknowledged") {
      // Drop the document as soon as the phone has saved its receipt. Keep just the dedupe marker.
      row = { runId, fingerprint: row.fingerprint, status: "acknowledged" };
      store().register(key, row, { ttlMs: ttl });
    }
    const { fingerprint, ...response } = row;
    return response;
  }

  for (const name of ["submit", "status", "cancel", "ack"]) {
    api.registerGatewayMethod("pinkie.dsh." + name, async ({ client, params, respond }) => {
      try {
        const answer = await dispatch(name, client, params);
        respond(true, { engine: "dsh", ...answer });
      } catch {
        respond(false, undefined, { code: "INVALID_REQUEST", message: "无法确认这次文档任务，请检查连接和执行端。" });
      }
    }, { scope: name === "status" ? "operator.read" : "operator.write" });
  }
  api.on("gateway_stop", async () => {
    stopped = true;
    const work = [...active.values()];
    for (const worker of work) worker.controller.abort();
    await Promise.allSettled(work.map(w => w.finished));
  });
}
