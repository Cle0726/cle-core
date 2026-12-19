// Control UI tests cover Cron job-menu keyboard dismissal.
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CronJob } from "../../api/types.ts";
import { DEFAULT_CRON_FORM } from "../../lib/cron/index.ts";
import { renderCron } from "./view.ts";

type CronProps = Parameters<typeof renderCron>[0];

function createJob(id: string): CronJob {
  return {
    id,
    name: `Synthetic ${id}`,
    enabled: true,
    createdAtMs: 0,
    updatedAtMs: 0,
    schedule: { kind: "cron", expr: "0 9 * * *" },
    sessionTarget: "main",
    wakeMode: "next-heartbeat",
    payload: { kind: "systemEvent", text: "fixture" },
  };
}

function createProps(overrides: Partial<CronProps> = {}): CronProps {
  return {
    basePath: "",
    loading: false,
    jobsLoadingMore: false,
    status: null,
    jobs: [],
    jobsTotal: 0,
    jobsHasMore: false,
    jobsQuery: "",
    jobsEnabledFilter: "all",
    jobsScheduleKindFilter: "all",
    jobsLastStatusFilter: "all",
    jobsSortBy: "nextRunAtMs",
    jobsSortDir: "asc",
    error: null,
    busy: false,
    form: { ...DEFAULT_CRON_FORM },
    fieldErrors: {},
    canSubmit: true,
    editingJobId: null,
    channels: [],
    channelLabels: {},
    runsJobId: null,
    runs: [],
    runsTotal: 0,
    runsHasMore: false,
    runsLoadingMore: false,
    runsScope: "all",
    runsStatuses: [],
    runsDeliveryStatuses: [],
    runsStatusFilter: "all",
    runsQuery: "",
    runsSortDir: "desc",
    agentSuggestions: [],
    modelSuggestions: [],
    thinkingSuggestions: [],
    timezoneSuggestions: [],
    deliveryToSuggestions: [],
    accountSuggestions: [],
    onFormChange: () => undefined,
    onRefresh: () => undefined,
    onAdd: () => undefined,
    onEdit: () => undefined,
    onClone: () => undefined,
    onCancelEdit: () => undefined,
    onToggle: () => undefined,
    onRun: () => undefined,
    onRemove: () => undefined,
    onLoadRuns: () => undefined,
    onLoadMoreJobs: () => undefined,
    onJobsFiltersChange: () => undefined,
    onJobsFiltersReset: () => undefined,
    onLoadMoreRuns: () => undefined,
    onRunsFiltersChange: () => undefined,
    ...overrides,
  };
}

function mountMenu() {
  const container = document.createElement("div");
  document.body.append(container);
  const invoked = vi.fn();
  render(
    renderCron(
      createProps({
        jobs: ["first", "second"].map(createJob),
        onRun: invoked,
        onToggle: invoked,
        onClone: invoked,
        onRemove: invoked,
      }),
    ),
    container,
  );
  const [first, second] = container.querySelectorAll<HTMLDetailsElement>(".cron-job-menu");
  const trigger = second!.querySelector("summary")!;
  const item = second!.querySelector<HTMLButtonElement>("[role=menuitem]")!;
  first!.open = true;
  second!.open = true;
  item.focus();
  return { container, first: first!, second: second!, trigger, item, invoked };
}

function escape(target: Element, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => document.body.replaceChildren());

describe("Cron job actions Escape focus", () => {
  it("closes only the focused open job menu, returns focus, and invokes no job action", () => {
    const { container, first, second, trigger, item, invoked } = mountMenu();
    const outsideKeydown = vi.fn();
    container.addEventListener("keydown", outsideKeydown);

    const key = escape(item);

    expect(second.open).toBe(false);
    expect(first.open).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(key.defaultPrevented).toBe(true);
    expect(outsideKeydown).not.toHaveBeenCalled();
    expect(invoked).not.toHaveBeenCalled();
    expect(escape(trigger).defaultPrevented).toBe(false);
    expect(outsideKeydown).toHaveBeenCalledTimes(1);
  });

  it("leaves IME, already handled, and unrelated Escape events alone", () => {
    const { container, second, item } = mountMenu();
    const handled = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    handled.preventDefault();
    item.dispatchEvent(handled);
    expect(second.open).toBe(true);
    expect(escape(item, { isComposing: true }).defaultPrevented).toBe(false);
    expect(escape(item, { keyCode: 229 }).defaultPrevented).toBe(false);
    expect(escape(container).defaultPrevented).toBe(false);
    expect(second.open).toBe(true);
    expect(document.activeElement).toBe(item);
  });
});
