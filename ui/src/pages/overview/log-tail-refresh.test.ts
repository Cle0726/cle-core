/* @vitest-environment jsdom */
import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { t } from "../../i18n/index.ts";
import { renderOverviewLogTail } from "./log-tail.ts";

afterEach(() => document.body.replaceChildren());

it("provides an independently focusable named refresh button without toggling the details", () => {
  const container = document.createElement("div");
  document.body.append(container);
  const refresh = vi.fn();
  render(renderOverviewLogTail({ lines: ["synthetic line"], onRefreshLogs: refresh }), container);
  const details = container.querySelector("details")!;
  const button = details.querySelector<HTMLButtonElement>(".ov-log-refresh")!;
  expect(button).toBeInstanceOf(HTMLButtonElement);
  expect(button.getAttribute("type")).toBe("button");
  expect(button.getAttribute("aria-label")).toBe(
    `${t("common.refresh")}: ${t("overview.logTail.title")}`,
  );
  button.focus();
  expect(document.activeElement).toBe(button);
  button.click();
  expect(refresh).toHaveBeenCalledOnce();
  expect(details.open).toBe(true);
});
