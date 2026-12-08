// Doctor service repair policy tests cover env parsing and external-supervisor gating.
import { describe, expect, it, vi } from "vitest";
import type { DoctorPrompter } from "./doctor-prompter.js";
import {
  SERVICE_REPAIR_POLICY_ENV,
  confirmDoctorServiceRepair,
  isServiceRepairExternallyManaged,
  resolveServiceRepairPolicy,
} from "./doctor-service-repair-policy.js";

describe("resolveServiceRepairPolicy", () => {
  it("defaults to auto when unset or unknown", () => {
    expect(resolveServiceRepairPolicy({})).toBe("auto");
    expect(resolveServiceRepairPolicy({ [SERVICE_REPAIR_POLICY_ENV]: "bogus" })).toBe("auto");
    expect(resolveServiceRepairPolicy({ [SERVICE_REPAIR_POLICY_ENV]: "  " })).toBe("auto");
  });

  it("accepts auto/external case-insensitively with whitespace", () => {
    expect(resolveServiceRepairPolicy({ [SERVICE_REPAIR_POLICY_ENV]: " External " })).toBe(
      "external",
    );
    expect(resolveServiceRepairPolicy({ [SERVICE_REPAIR_POLICY_ENV]: "AUTO" })).toBe("auto");
  });
});

describe("isServiceRepairExternallyManaged", () => {
  it("is true only for external", () => {
    expect(isServiceRepairExternallyManaged("external")).toBe(true);
    expect(isServiceRepairExternallyManaged("auto")).toBe(false);
  });
});

describe("confirmDoctorServiceRepair", () => {
  const params = {
    message: "Repair?",
  } as unknown as Parameters<DoctorPrompter["confirmRuntimeRepair"]>[0];

  it("skips the prompt when external", async () => {
    const confirmRuntimeRepair = vi.fn(async () => true);
    const prompter = { confirmRuntimeRepair } as unknown as DoctorPrompter;
    await expect(confirmDoctorServiceRepair(prompter, params, "external")).resolves.toBe(false);
    expect(confirmRuntimeRepair).not.toHaveBeenCalled();
  });

  it("delegates to the prompter when auto", async () => {
    const confirmRuntimeRepair = vi.fn(async () => true);
    const prompter = { confirmRuntimeRepair } as unknown as DoctorPrompter;
    await expect(confirmDoctorServiceRepair(prompter, params, "auto")).resolves.toBe(true);
    expect(confirmRuntimeRepair).toHaveBeenCalledWith(params);
  });
});
