/* @vitest-environment jsdom */
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import type { GatewayEventListener } from "../../api/gateway.ts";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import "./tasks-page.ts";
import type { TaskSummary } from "./data.ts";

function task(id: string, status: TaskSummary["status"]): TaskSummary {
  return { id, taskId: id, status, title: `Synthetic ${id}` };
}

function mountTasks() {
  const requests: ((value: { tasks: TaskSummary[] }) => void)[] = [];
  const request = vi.fn(
    (_: string) =>
      new Promise<{ tasks: TaskSummary[] }>((resolve) => {
        requests.push(resolve);
      }),
  );
  let eventListener: GatewayEventListener | undefined;
  const context = {
    basePath: "",
    gateway: {
      snapshot: { connected: true, client: { request }, hello: null },
      subscribe: () => () => undefined,
      subscribeEvents: (listener: GatewayEventListener) => {
        eventListener = listener;
        return () => undefined;
      },
    },
  } as unknown as ApplicationContext;
  const host = document.createElement("div");
  const provider = new ContextProvider(host, {
    context: applicationContext,
    initialValue: context,
  });
  provider.setValue(context);
  const page = document.createElement("openclaw-tasks-page") as LitElement;
  host.append(page);
  document.body.append(host);
  return {
    page,
    request,
    sendTaskEvent(payload: unknown) {
      eventListener?.({ type: "event", event: "task", payload });
    },
    fulfillBoth(tasks: TaskSummary[]) {
      expect(requests).toHaveLength(2);
      requests.splice(0).forEach((resolve) => resolve({ tasks }));
    },
  };
}

afterEach(() => document.body.replaceChildren());

it("keeps live updates and deletions while accepting unrelated rows from a delayed refresh", async () => {
  const { page, request, sendTaskEvent, fulfillBoth } = mountTasks();
  const query = (section: "active" | "recent", id: string) =>
    page.querySelector(`[data-task-section="${section}"] [data-task-id="${id}"]`);
  const running = task("running", "running");
  const deleted = task("deleted", "queued");
  const unrelated = task("unrelated", "completed");
  fulfillBoth([running, deleted]);
  await vi.waitFor(() => expect(query("active", running.id)).not.toBeNull());

  page.querySelector<HTMLButtonElement>(".content-header button")!.click();
  sendTaskEvent({ action: "upserted", task: { ...running, status: "completed" } });
  sendTaskEvent({ action: "deleted", taskId: deleted.id });
  await page.updateComplete;
  expect(query("recent", running.id)).not.toBeNull();
  expect(query("active", deleted.id)).toBeNull();

  fulfillBoth([running, deleted, unrelated]);
  await vi.waitFor(() => expect(query("recent", unrelated.id)).not.toBeNull());
  expect(query("recent", running.id)).not.toBeNull();
  expect(query("active", running.id)).toBeNull();
  expect(query("active", deleted.id)).toBeNull();
  expect(request.mock.calls.map(([method]) => method)).toEqual(
    Array.from({ length: 4 }, () => "tasks.list"),
  );
});
