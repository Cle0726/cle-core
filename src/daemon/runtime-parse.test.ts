// Daemon runtime-parse tests cover key-value output parsing.
import { describe, expect, it } from "vitest";
import { parseKeyValueOutput } from "./runtime-parse.js";

describe("parseKeyValueOutput", () => {
  it("parses key-value lines with the given separator", () => {
    expect(parseKeyValueOutput("State=running\nPID=42", "=")).toEqual({
      state: "running",
      pid: "42",
    });
  });

  it("lowercases keys and trims keys and values", () => {
    expect(parseKeyValueOutput("  Main PID :  123  ", ":")).toEqual({
      "main pid": "123",
    });
  });

  it("handles CRLF line endings", () => {
    expect(parseKeyValueOutput("A=1\r\nB=2\r\n", "=")).toEqual({ a: "1", b: "2" });
  });

  it("skips blank lines and lines without a separator", () => {
    expect(parseKeyValueOutput("\n\nnoseparator\nA=1\n", "=")).toEqual({ a: "1" });
  });

  it("skips lines where the separator is at index 0 or the key is blank", () => {
    expect(parseKeyValueOutput("=value\n   =x", "=")).toEqual({});
  });

  it("splits only on the first separator occurrence", () => {
    expect(parseKeyValueOutput("Path=/a=b=c", "=")).toEqual({ path: "/a=b=c" });
  });

  it("supports multi-character separators and keeps empty values", () => {
    expect(parseKeyValueOutput("Key => val\nEmpty =>", "=>")).toEqual({
      key: "val",
      empty: "",
    });
  });

  it("lets later duplicate keys win", () => {
    expect(parseKeyValueOutput("a=1\nA=2", "=")).toEqual({ a: "2" });
  });

  it("returns an empty object for empty output", () => {
    expect(parseKeyValueOutput("", "=")).toEqual({});
  });
});
