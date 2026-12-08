// Duration parser tests cover single units, composites, default units and errors.
import { describe, expect, it } from "vitest";
import { parseDurationMs } from "./parse-duration.js";

describe("parseDurationMs", () => {
  it("parses single units", () => {
    expect(parseDurationMs("500ms")).toBe(500);
    expect(parseDurationMs("30s")).toBe(30_000);
    expect(parseDurationMs("5m")).toBe(300_000);
    expect(parseDurationMs("2h")).toBe(7_200_000);
    expect(parseDurationMs("1d")).toBe(86_400_000);
  });

  it("treats bare numbers as ms by default and honors defaultUnit", () => {
    expect(parseDurationMs("250")).toBe(250);
    expect(parseDurationMs("2", { defaultUnit: "s" })).toBe(2000);
    expect(parseDurationMs("2m", { defaultUnit: "s" })).toBe(120_000);
  });

  it("parses fractional values with rounding", () => {
    expect(parseDurationMs("1.5s")).toBe(1500);
    expect(parseDurationMs("0.4ms")).toBe(0);
  });

  it("is case-insensitive and trims whitespace", () => {
    expect(parseDurationMs(" 1H ")).toBe(3_600_000);
  });

  it("parses composite durations", () => {
    expect(parseDurationMs("1h30m")).toBe(5_400_000);
    expect(parseDurationMs("2m500ms")).toBe(120_500);
  });

  it("rejects empty input", () => {
    expect(() => parseDurationMs("")).toThrow(/Invalid duration \(empty\): empty value\./);
  });

  it("rejects malformed input", () => {
    expect(() => parseDurationMs("abc")).toThrow(/Invalid duration: "abc"\./);
    expect(() => parseDurationMs("-1s")).toThrow(/Invalid duration/);
    expect(() => parseDurationMs("5x")).toThrow(/Invalid duration/);
  });

  it("rejects composite segments without a unit", () => {
    expect(() => parseDurationMs("1h30")).toThrow(/Invalid duration/);
    expect(() => parseDurationMs("1h 30m")).toThrow(/Invalid duration/);
  });

  it("rejects values beyond the safe integer range", () => {
    expect(() => parseDurationMs("99999999999999999999d")).toThrow(/Invalid duration/);
  });
});
