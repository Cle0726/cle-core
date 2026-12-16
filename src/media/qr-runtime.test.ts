// QR runtime tests cover text validation and lazy library loading.
import { describe, expect, it } from "vitest";
import { loadQrCodeRuntime, normalizeQrText } from "./qr-runtime.js";

describe("normalizeQrText", () => {
  it("returns non-empty strings unchanged", () => {
    expect(normalizeQrText("hello")).toBe("hello");
    expect(normalizeQrText(" ")).toBe(" ");
  });

  it("rejects empty text", () => {
    expect(() => normalizeQrText("")).toThrow("QR text must not be empty.");
  });

  it("rejects non-string input", () => {
    expect(() => normalizeQrText(123 as unknown as string)).toThrow(TypeError);
  });
});

describe("loadQrCodeRuntime", () => {
  it("loads the qrcode module once and returns the same runtime", async () => {
    const a = await loadQrCodeRuntime();
    const b = await loadQrCodeRuntime();
    expect(a).toBe(b);
    expect(typeof a.toString).toBe("function");
  });
});
