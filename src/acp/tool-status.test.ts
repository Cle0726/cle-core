/** Tests ACP tool status to terminal outcome mapping. */
import { describe, expect, it } from "vitest";
import { resolveAcpToolTerminalOutcome } from "./tool-status.js";

describe("resolveAcpToolTerminalOutcome", () => {
  it("maps completed and done to completed", () => {
    expect(resolveAcpToolTerminalOutcome("completed")).toBe("completed");
    expect(resolveAcpToolTerminalOutcome("done")).toBe("completed");
  });

  it("maps failed and error to failed", () => {
    expect(resolveAcpToolTerminalOutcome("failed")).toBe("failed");
    expect(resolveAcpToolTerminalOutcome("error")).toBe("failed");
  });

  it("maps cancelled to cancelled", () => {
    expect(resolveAcpToolTerminalOutcome("cancelled")).toBe("cancelled");
  });

  it("is case- and whitespace-insensitive", () => {
    expect(resolveAcpToolTerminalOutcome("  DONE ")).toBe("completed");
    expect(resolveAcpToolTerminalOutcome("Failed")).toBe("failed");
  });

  it("returns undefined for non-terminal or invalid statuses", () => {
    expect(resolveAcpToolTerminalOutcome("in_progress")).toBeUndefined();
    expect(resolveAcpToolTerminalOutcome("pending")).toBeUndefined();
    expect(resolveAcpToolTerminalOutcome("")).toBeUndefined();
    expect(resolveAcpToolTerminalOutcome(undefined)).toBeUndefined();
    expect(resolveAcpToolTerminalOutcome(42)).toBeUndefined();
  });

  it("does not resolve inherited object keys", () => {
    expect(resolveAcpToolTerminalOutcome("constructor")).toBeUndefined();
    expect(resolveAcpToolTerminalOutcome("toString")).toBeUndefined();
  });
});
