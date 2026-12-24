// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMascot } from "./mascot.ts";

describe("mascot done smile", () => {
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    stop = installMascot(document);
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  const smiles = () => document.querySelectorAll(".pinkie-mascot-done").length;
  const bubble = () => {
    const node = document.createElement("div");
    node.className = "chat-bubble streaming";
    document.body.append(node);
    return node;
  };

  it("smiles once after the work is gone, then leaves", async () => {
    const node = bubble();
    await vi.advanceTimersByTimeAsync(0);
    node.remove();
    await vi.advanceTimersByTimeAsync(800);
    expect(smiles()).toBe(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(smiles()).toBe(0);
  });

  it("stays quiet when the work resumes straight away", async () => {
    bubble().remove();
    const first = bubble();
    await vi.advanceTimersByTimeAsync(0);
    first.remove();
    await vi.advanceTimersByTimeAsync(200);
    bubble();
    await vi.advanceTimersByTimeAsync(2000);
    expect(smiles()).toBe(0);
  });
});
