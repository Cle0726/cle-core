import { expect, it } from "vitest";
import {
  isSideBySideConflictingAction,
  sideBySideUserEntryForAnswer,
} from "./side-by-side-message.ts";

it("finds the preceding user entry for an assistant answer without inventing IDs", () => {
  const user = { role: "user", __openclaw: { id: "u1" } };
  const answer = { role: "assistant", __openclaw: { id: "a1" } };
  expect(sideBySideUserEntryForAnswer([user, { role: "tool" }, answer], [answer])).toBe("u1");
  expect(sideBySideUserEntryForAnswer([user, answer], [{ role: "assistant" }])).toBe("");
  expect(sideBySideUserEntryForAnswer([answer], [answer])).toBe("");
});

it("blocks only transcript-changing actions while comparing", () => {
  expect(isSideBySideConflictingAction("重新回答")).toBe(true);
  expect(isSideBySideConflictingAction("编辑")).toBe(true);
  expect(isSideBySideConflictingAction("上一版")).toBe(true);
  expect(isSideBySideConflictingAction("复制")).toBe(false);
  expect(isSideBySideConflictingAction("有帮助")).toBe(false);
});
