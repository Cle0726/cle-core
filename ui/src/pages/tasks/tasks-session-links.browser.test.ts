import { ContextProvider } from "@lit/context";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import "./tasks-page.ts";

let host: HTMLDivElement | undefined;
afterEach(() => {
  host?.remove();
});

it.each([390, 820])("names each task's session link after its task at %dpx", async (width) => {
  await page.viewport(width, 900);
  const request = vi.fn(async (method: string) => {
    if (method !== "tasks.list") {
      throw new Error(`Unexpected tasks request: ${method}`);
    }
    return {
      tasks: [
        {
          id: "review",
          status: "running",
          title: "Review layout",
          sessionKey: "agent:main:original",
          childSessionKey: "agent:main:subagent:review",
        },
        {
          id: "index",
          status: "completed",
          title: "Build sample index",
          sessionKey: "agent:main:subagent:index",
        },
      ],
    };
  });
  const client = { request } as unknown as GatewayBrowserClient;
  const navigate = vi.fn();
  const context = {
    gateway: {
      snapshot: { client, connected: true },
      subscribe: () => () => {},
      subscribeEvents: () => () => {},
    },
    basePath: "",
    navigate,
  } as unknown as ApplicationContext;

  host = document.createElement("div");
  const provider = new ContextProvider(host, { context: applicationContext });
  provider.setValue(context);
  host.append(document.createElement("openclaw-tasks-page"));
  document.body.append(host);

  await expect.element(page.getByText("Review layout", { exact: true })).toBeVisible();
  const review = page.getByRole("link", { name: "Open session: Review layout", exact: true });
  const index = page.getByRole("link", { name: "Open session: Build sample index", exact: true });
  await expect.element(review).toBeVisible();
  await expect.element(index).toBeVisible();
  await review.click();
  expect(navigate).toHaveBeenCalledExactlyOnceWith("chat", {
    search: "?session=agent%3Amain%3Asubagent%3Areview",
  });
  expect(request).toHaveBeenCalledTimes(2);
});
