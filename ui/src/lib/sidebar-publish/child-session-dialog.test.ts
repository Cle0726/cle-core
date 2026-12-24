/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { openChildSessionDialog } from "./child-session-dialog.ts";
afterEach(() => {
  document.body.replaceChildren();
});
it("requires explicit confirmation, preserves fork options and prevents repeated submit", async () => {
  let resolve!: (result: unknown) => void;
  const request = vi.fn(
    () =>
      new Promise<unknown>((r) => {
        resolve = r;
      }),
  );
  const navigate = vi.fn();
  const invalidated = vi.fn();
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const close = openChildSessionDialog(
    "agent:chat:fixture",
    "示例",
    { fromMessage: true, forkAt: "m1", returnFocus: opener },
    { request, navigate, invalidate: invalidated, isCurrent: () => true },
  );
  const form = document.querySelector<HTMLFormElement>(".pinkie-child-dialog")!;
  expect(document.activeElement).toBe(form.querySelector("textarea"));
  expect(request).not.toHaveBeenCalled();
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  submit();
  expect(request).not.toHaveBeenCalled();
  form.querySelector("textarea")!.value = "合成任务";
  form.querySelector<HTMLInputElement>('input:not([type="radio"])')!.value = "  例子  ";
  submit();
  submit();
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "pinkie.session.start.user",
    {
      parentKey: "agent:chat:fixture",
      prompt: "合成任务",
      title: "例子",
      context: "fork",
      forkAt: "m1",
    },
    45000,
  );
  close();
  resolve({ key: "agent:chat:pinkie-child:synthetic" });
  await Promise.resolve();
  await Promise.resolve();
  expect(navigate).not.toHaveBeenCalled();
  expect(invalidated).not.toHaveBeenCalled();
});

it("uses explicit fresh context, reports a failed request and ignores a stale parent", async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error("合成失败"));
  const navigate = vi.fn();
  let current = true;
  openChildSessionDialog(
    "agent:main:fixture",
    "示例",
    {},
    { request, navigate, invalidate: vi.fn(), isCurrent: () => current },
  );
  const form = document.querySelector<HTMLFormElement>(".pinkie-child-dialog")!;
  form.querySelector("textarea")!.value = "合成任务";
  form.querySelector<HTMLInputElement>('input[value="fresh"]')!.checked = true;
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "pinkie.session.start.user",
    { parentKey: "agent:main:fixture", prompt: "合成任务", context: "fresh" },
    45000,
  );
  expect(form.querySelector(".laolao-modal__error")?.textContent).toBe("合成失败");
  expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  current = false;
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  expect(request).toHaveBeenCalledTimes(1);
  expect(form.isConnected).toBe(false);
  expect(navigate).not.toHaveBeenCalled();
});

it("a confirmed current synthetic response invalidates and navigates once", async () => {
  const request = vi.fn(async () => ({ key: "agent:main:pinkie-child:fixture" }));
  const navigate = vi.fn();
  const invalidate = vi.fn();
  openChildSessionDialog(
    "agent:main:fixture",
    "示例",
    {},
    { request, navigate, invalidate, isCurrent: () => true },
  );
  const form = document.querySelector<HTMLFormElement>(".pinkie-child-dialog")!;
  form.querySelector("textarea")!.value = "合成任务";
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  expect(form.isConnected).toBe(false);
  expect(invalidate).toHaveBeenCalledOnce();
  expect(navigate).toHaveBeenCalledExactlyOnceWith("agent:main:pinkie-child:fixture");
});
