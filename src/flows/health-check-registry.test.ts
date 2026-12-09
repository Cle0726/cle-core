// Health check registry tests cover registration, lookup, and reserved-id rejection.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearHealthChecksForTest,
  getHealthCheck,
  HealthCheckRegistrationError,
  listExtensionHealthChecksForDoctor,
  listHealthChecks,
  registerHealthCheck,
} from "./health-check-registry.js";
import type { HealthCheck } from "./health-checks.js";

function makeCheck(id: string, kind: HealthCheck["kind"] = "plugin"): HealthCheck {
  return { id, kind, description: `check ${id}`, detect: async () => [] };
}

describe("health check registry", () => {
  beforeEach(() => clearHealthChecksForTest());
  afterEach(() => clearHealthChecksForTest());

  it("registers checks and returns them in insertion order", () => {
    registerHealthCheck(makeCheck("b/one"));
    registerHealthCheck(makeCheck("a/two"));
    expect(listHealthChecks().map((c) => c.id)).toEqual(["b/one", "a/two"]);
  });

  it("looks up checks by id", () => {
    const check = makeCheck("p/find");
    registerHealthCheck(check);
    expect(getHealthCheck("p/find")).toBe(check);
    expect(getHealthCheck("p/missing")).toBeUndefined();
  });

  it("rejects duplicate ids with a typed error", () => {
    registerHealthCheck(makeCheck("p/dup"));
    let caught: unknown;
    try {
      registerHealthCheck(makeCheck("p/dup"));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(HealthCheckRegistrationError);
    const error = caught as HealthCheckRegistrationError;
    expect(error.code).toBe("OC_DOCTOR_DUPLICATE_CHECK");
    expect(error.checkId).toBe("p/dup");
    expect(error.message).toBe("health check already registered: p/dup");
    expect(error.name).toBe("HealthCheckRegistrationError");
  });

  it("returns a copy so callers cannot mutate the registry", () => {
    registerHealthCheck(makeCheck("p/copy"));
    (listHealthChecks() as HealthCheck[]).pop();
    expect(listHealthChecks()).toHaveLength(1);
  });

  it("clears all checks", () => {
    registerHealthCheck(makeCheck("p/clear"));
    clearHealthChecksForTest();
    expect(listHealthChecks()).toEqual([]);
  });

  describe("listExtensionHealthChecksForDoctor", () => {
    it("returns only non-core registered checks", () => {
      registerHealthCheck(makeCheck("ext/a"));
      registerHealthCheck(makeCheck("ext/core-kind", "core"));
      expect(listExtensionHealthChecksForDoctor([]).map((c) => c.id)).toEqual(["ext/a"]);
    });

    it("rejects ids under the reserved core/doctor/ prefix", () => {
      registerHealthCheck(makeCheck("core/doctor/spoof"));
      expect(() => listExtensionHealthChecksForDoctor([])).toThrow(HealthCheckRegistrationError);
    });

    it("rejects ids that collide with supplied core checks", () => {
      registerHealthCheck(makeCheck("shared/id"));
      expect(() => listExtensionHealthChecksForDoctor([makeCheck("shared/id", "core")])).toThrow(
        HealthCheckRegistrationError,
      );
    });
  });
});
