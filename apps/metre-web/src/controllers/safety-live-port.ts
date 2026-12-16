import type { SafetyControllerPorts } from "./safety-controller.js";
import type { ExecApprovalsFile, ExecApprovalsGateway } from "../components/permissions/perm-policy.js";
import { ThreadRpcClient, type ThreadRpcClientPorts } from "../transport/thread-rpc-client.js";

/** Live adapter. Never send a write without a current snapshot hash. */
export function createSafetyLivePort(
  ports: ThreadRpcClientPorts,
  isLocked: () => boolean,
): SafetyControllerPorts {
  const client = new ThreadRpcClient(ports);
  const gateway: ExecApprovalsGateway = {
    async get() {
      const snapshot = await client.getExecApprovals();
      if (!snapshot.hash || typeof snapshot.file.version !== "number") {
        throw new Error("无法读取允许清单版本，请重试");
      }
      return { file: snapshot.file as unknown as ExecApprovalsFile, hash: snapshot.hash };
    },
    async set({ file, baseHash }) {
      if (isLocked()) {
        throw new Error("已锁定，不能修改权限");
      }
      if (!baseHash) {
        throw new Error("缺少配置版本，请重新读取后重试");
      }
      const snapshot = await client.setExecApprovals(file as unknown as Record<string, unknown>, baseHash);
      if (!snapshot.hash || typeof snapshot.file.version !== "number") {
        throw new Error("保存后无法读取配置版本，请刷新");
      }
      return { file: snapshot.file as unknown as ExecApprovalsFile, hash: snapshot.hash };
    },
  };
  return {
    lockPort: ports.rpc,
    approvalPort: ports.rpc,
    approvalThreadId: "",
    execApprovalsGateway: gateway,
    runtimePolicy: { maxRuntimeMode: "approval-required" },
  };
}
