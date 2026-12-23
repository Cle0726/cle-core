/* @vitest-environment jsdom */

import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import type { UsageProps } from "./types.ts";
import { renderUsage } from "./view.ts";

const noop = vi.fn();

function createUsageProps(overrides: Partial<UsageProps> = {}): UsageProps {
  return {
    data: {
      loading: false,
      error: null,
      sessions: [],
      agents: [],
      sessionsLimitReached: false,
      totals: null,
      aggregates: null,
      costDaily: [],
      cacheStatus: undefined,
      providerUsage: [],
    },
    filters: {
      startDate: "2026-05-14",
      endDate: "2026-05-14",
      scope: "family",
      selectedSessions: [],
      selectedDays: [],
      selectedHours: [],
      agentId: null,
      query: "",
      queryDraft: "",
      timeZone: "local",
    },
    display: {
      chartMode: "tokens",
      dailyChartMode: "total",
      sessionSort: "tokens",
      sessionSortDir: "desc",
      recentSessions: [],
      sessionsTab: "all",
      visibleColumns: [],
      contextExpanded: false,
      headerPinned: false,
    },
    detail: {
      timeSeriesMode: "cumulative",
      timeSeriesBreakdownMode: "total",
      timeSeries: null,
      timeSeriesLoading: false,
      timeSeriesCursorStart: null,
      timeSeriesCursorEnd: null,
      sessionLogs: null,
      sessionLogsLoading: false,
      sessionLogsExpanded: false,
      logFilters: {
        roles: [],
        tools: [],
        hasTools: false,
        query: "",
      },
    },
    callbacks: {
      filters: {
        onStartDateChange: noop,
        onEndDateChange: noop,
        onScopeChange: noop,
        onAgentChange: noop,
        onRefresh: noop,
        onTimeZoneChange: noop,
        onToggleHeaderPinned: noop,
        onSelectDay: noop,
        onSelectHour: noop,
        onClearDays: noop,
        onClearHours: noop,
        onClearSessions: noop,
        onClearFilters: noop,
        onQueryDraftChange: noop,
        onApplyQuery: noop,
        onClearQuery: noop,
      },
      display: {
        onChartModeChange: noop,
        onDailyChartModeChange: noop,
        onSessionSortChange: noop,
        onSessionSortDirChange: noop,
        onSessionsTabChange: noop,
        onToggleColumn: noop,
      },
      details: {
        onToggleContextExpanded: noop,
        onToggleSessionLogsExpanded: noop,
        onLogFilterRolesChange: noop,
        onLogFilterToolsChange: noop,
        onLogFilterHasToolsChange: noop,
        onLogFilterQueryChange: noop,
        onLogFilterClear: noop,
        onSelectSession: noop,
        onTimeSeriesModeChange: noop,
        onTimeSeriesBreakdownChange: noop,
        onTimeSeriesCursorRangeChange: noop,
      },
    },
    ...overrides,
  };
}

describe("renderUsage", () => {
  it("keeps selected session labels on UTF-16 boundaries", () => {
    const container = document.createElement("div");
    const label = `${"a".repeat(19)}🚀${"b".repeat(28)}🚀tail`;
    const session = {
      key: "agent:main:emoji",
      label,
      agentId: "main",
      updatedAt: Date.now(),
      usage: {
        input: 1,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 1,
        totalCost: 0,
        inputCost: 0,
        outputCost: 0,
        cacheReadCost: 0,
        cacheWriteCost: 0,
        missingCostEntries: 0,
      },
    } satisfies UsageProps["data"]["sessions"][number];

    render(
      renderUsage(
        createUsageProps({
          data: { ...createUsageProps().data, sessions: [session] },
          filters: {
            ...createUsageProps().filters,
            selectedSessions: [session.key],
          },
        }),
      ),
      container,
    );

    expect(container.querySelector(".filter-chip-label")?.textContent).toContain(
      `${"a".repeat(19)}…`,
    );
    expect(container.querySelector(".session-detail-title")?.textContent?.trim()).toBe(
      `${"a".repeat(19)}🚀${"b".repeat(28)}…`,
    );
  });

  it("drops the empty-state title and the example filter placeholder in Metre mode", () => {
    const root = document.documentElement;
    const container = document.createElement("div");
    root.setAttribute("data-laolao-mode", "metre");
    try {
      render(renderUsage(createUsageProps()), container);
      expect(container.querySelector(".usage-empty-state")).not.toBeNull();
      expect(container.querySelector(".usage-empty-state__title")).toBeNull();
      expect(container.textContent).not.toContain("从日期范围开始");
      expect(container.textContent).not.toContain("Start from a date range");
      const input = container.querySelector<HTMLInputElement>(".usage-query-input");
      expect(input).not.toBeNull();
      expect(input?.getAttribute("placeholder")).toBe("");
    } finally {
      root.removeAttribute("data-laolao-mode");
    }
  });

  it("keeps the empty-state title and the filter placeholder outside Metre mode", () => {
    const container = document.createElement("div");
    render(renderUsage(createUsageProps()), container);
    expect(container.querySelector(".usage-empty-state__title")?.textContent).toBeTruthy();
    expect(
      container.querySelector<HTMLInputElement>(".usage-query-input")?.getAttribute("placeholder"),
    ).toContain("minTokens:2000");
  });

  it("omits the duplicate inner page heading because the shell owns tab headings", () => {
    const container = document.createElement("div");

    render(renderUsage(createUsageProps()), container);

    expect(container.querySelector(".usage-page-header")).toBeNull();
    expect(container.querySelector(".usage-page-title")).toBeNull();
    expect(container.querySelector(".usage-header")).not.toBeNull();
  });

  it("shows configured agents in the agent filter even before their usage sessions load", () => {
    const container = document.createElement("div");

    render(
      renderUsage(
        createUsageProps({
          data: {
            ...createUsageProps().data,
            agents: ["main", "research"],
            sessions: [
              {
                key: "agent:main:main",
                agentId: "main",
                lastUpdated: Date.now(),
                usage: null,
              } as UsageProps["data"]["sessions"][number],
            ],
          },
        }),
      ),
      container,
    );

    const agentFilter = container.querySelector(".usage-filter-select");

    expect(agentFilter?.textContent).toContain("main");
    expect(agentFilter?.textContent).toContain("research");
  });

  it("keeps agent choices interactive but closes their popover on an outside click", () => {
    const container = document.createElement("div");
    document.body.append(container);
    try {
      const props = createUsageProps();
      props.data.agents = ["research"];
      props.data.sessions = [{ key: "sample", channel: "web", usage: null }];
      const onAgentChange = vi.fn();
      props.callbacks.filters.onAgentChange = onAgentChange;
      render(renderUsage(props), container);
      const [agent, channel] =
        container.querySelectorAll<HTMLDetailsElement>(".usage-filter-select");

      agent.open = true;
      agent.dispatchEvent(new Event("toggle"));
      agent.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click();
      expect(onAgentChange).toHaveBeenCalledWith("research");
      expect(agent.open).toBe(true);

      channel.querySelector("summary")!.click();
      expect(agent.open).toBe(false);
      expect(channel.open).toBe(true);
      channel.open = false;

      agent.open = true;
      agent.dispatchEvent(new Event("toggle"));
      container.querySelector<HTMLInputElement>(".usage-query-input")!.click();
      expect(agent.open).toBe(false);
      expect(onAgentChange).toHaveBeenCalledTimes(1);
    } finally {
      container.remove();
    }
  });

  it("dismisses only the focused filter on Escape and returns focus to its summary", () => {
    const container = document.createElement("div");
    document.body.append(container);
    try {
      const props = createUsageProps();
      props.data.agents = ["research"];
      props.data.sessions = [{ key: "sample", channel: "web", usage: null }];
      render(renderUsage(props), container);
      const [agent, channel] =
        container.querySelectorAll<HTMLDetailsElement>(".usage-filter-select");
      channel.open = true;
      const input = channel.querySelector("input")!;
      input.focus();
      const escape = (options: KeyboardEventInit = {}) =>
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
          ...options,
        });

      input.dispatchEvent(escape({ isComposing: true }));
      const handled = escape();
      handled.preventDefault();
      input.dispatchEvent(handled);
      expect(channel.open).toBe(true);

      const dismiss = escape();
      input.dispatchEvent(dismiss);
      expect(channel.open).toBe(false);
      expect(dismiss.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(channel.querySelector("summary"));
      expect(agent.open).toBe(false);

      const closed = escape();
      channel.querySelector("summary")!.dispatchEvent(closed);
      expect(closed.defaultPrevented).toBe(false);
    } finally {
      container.remove();
    }
  });

  it("returns to the export summary on Escape without downloading a file", () => {
    const container = document.createElement("div");
    document.body.append(container);
    try {
      const props = createUsageProps();
      props.data.sessions = [{ key: "sample", channel: "web", usage: null }];
      render(renderUsage(props), container);
      const menu = container.querySelector<HTMLDetailsElement>(".usage-export-menu")!;
      menu.open = true;
      const item = menu.querySelector<HTMLButtonElement>("button:not(:disabled)")!;
      item.focus();
      const clicked = vi.fn();
      item.addEventListener("click", clicked);
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      item.dispatchEvent(escape);
      expect(menu.open).toBe(false);
      expect(document.activeElement).toBe(menu.querySelector("summary"));
      expect(escape.defaultPrevented).toBe(true);
      expect(clicked).not.toHaveBeenCalled();
    } finally {
      container.remove();
    }
  });

  it("updates filter controls from the draft without changing the applied session count", () => {
    const props = createUsageProps();
    props.data.sessions = [
      { key: "sample", channel: "web", usage: null },
      { key: "other", channel: "email", usage: null },
    ];
    const container = document.createElement("div");
    const paint = () => render(renderUsage(props), container);
    paint();
    const matchHint = container.querySelector(
      ".usage-query-actions .usage-query-hint",
    )!.textContent;
    const channel = () => container.querySelectorAll<HTMLDetailsElement>(".usage-filter-select")[1];
    const clear = () => channel().querySelectorAll("button")[1];
    const option = () => channel().querySelector<HTMLInputElement>("input")!;
    props.filters.queryDraft = "channel:web";
    paint();
    expect(option().checked).toBe(true);
    expect(clear().disabled).toBe(false);
    expect(channel().querySelector(".usage-filter-badge")!.textContent).toBe("1");
    expect(container.querySelector(".usage-query-actions .usage-query-hint")!.textContent).toBe(
      matchHint,
    );
    props.filters.query = props.filters.queryDraft;
    paint();
    const appliedHint = container.querySelector(
      ".usage-query-actions .usage-query-hint",
    )!.textContent;
    expect(appliedHint).not.toBe(matchHint);
    props.filters.queryDraft = "";
    paint();
    expect(option().checked).toBe(false);
    expect(clear().disabled).toBe(true);
    expect(container.querySelector(".usage-query-actions .usage-query-hint")!.textContent).toBe(
      appliedHint,
    );
  });

  it("renders provider plans, quotas, and billing independently of session usage", () => {
    const container = document.createElement("div");

    render(
      renderUsage(
        createUsageProps({
          data: {
            ...createUsageProps().data,
            providerUsage: [
              {
                provider: "openrouter",
                displayName: "OpenRouter",
                plan: "Production",
                windows: [{ label: "API key budget", usedPercent: 25 }],
                billing: [
                  {
                    type: "balance",
                    label: "Account balance",
                    amount: 64.5,
                    unit: "USD",
                  },
                  {
                    type: "budget",
                    label: "API key budget",
                    used: 5,
                    limit: 20,
                    unit: "USD",
                  },
                ],
              },
            ],
          },
        }),
      ),
      container,
    );

    const card = container.querySelector(".provider-usage-card");
    expect(card?.textContent).toContain("OpenRouter");
    expect(card?.textContent).toContain("Production");
    expect(card?.textContent).toContain("75% left");
    expect(card?.textContent).toContain("$64.50");
    expect(card?.textContent).toContain("$5.00 / $20.00");
  });

  it("renders provider-reported cost history and attribution", () => {
    const container = document.createElement("div");

    render(
      renderUsage(
        createUsageProps({
          data: {
            ...createUsageProps().data,
            providerUsage: [
              {
                provider: "openai",
                displayName: "OpenAI",
                plan: "Admin API",
                windows: [],
                costHistory: {
                  unit: "USD",
                  periodDays: 30,
                  daily: [
                    {
                      date: new Date().toISOString().slice(0, 10),
                      amount: 12.5,
                      requests: 42,
                      inputTokens: 1_000,
                      cacheReadTokens: 400,
                      cacheWriteTokens: 0,
                      outputTokens: 250,
                      totalTokens: 1_250,
                    },
                    {
                      date: "2026-01-01",
                      amount: 0,
                      requests: 1,
                      inputTokens: 50,
                      cacheReadTokens: 0,
                      cacheWriteTokens: 0,
                      outputTokens: 10,
                      totalTokens: 60,
                    },
                  ],
                  models: [
                    {
                      name: "gpt-5.5",
                      requests: 42,
                      inputTokens: 1_000,
                      cacheReadTokens: 400,
                      cacheWriteTokens: 0,
                      outputTokens: 250,
                      totalTokens: 1_250,
                    },
                  ],
                  categories: [{ name: "Responses", amount: 12.5 }],
                },
              },
            ],
          },
        }),
      ),
      container,
    );

    const card = container.querySelector(".provider-usage-card");
    expect(card?.textContent).toContain("$12.50");
    expect(card?.textContent).toContain("43 requests");
    expect(card?.textContent).toContain("gpt-5.5");
    expect(card?.textContent).toContain("Responses");
    const bars = card?.querySelectorAll<HTMLElement>(".provider-cost-chart span");
    expect(bars).toHaveLength(2);
    expect(bars?.[0]?.style.height).toBe("100%");
    expect(bars?.[1]?.style.height).toBe("0%");
  });

  it("filters visible sessions when an agent scope is selected", () => {
    const container = document.createElement("div");

    render(
      renderUsage(
        createUsageProps({
          data: {
            ...createUsageProps().data,
            agents: ["main", "research"],
            sessions: [
              {
                key: "agent:main:main",
                agentId: "main",
                lastUpdated: Date.now(),
                usage: {
                  totalTokens: 10,
                  totalCost: 0,
                } as UsageProps["data"]["sessions"][number]["usage"],
              } as UsageProps["data"]["sessions"][number],
              {
                key: "agent:research:main",
                agentId: "research",
                lastUpdated: Date.now(),
                usage: {
                  totalTokens: 20,
                  totalCost: 0,
                } as UsageProps["data"]["sessions"][number]["usage"],
              } as UsageProps["data"]["sessions"][number],
            ],
          },
          filters: {
            ...createUsageProps().filters,
            agentId: "research",
          },
        }),
      ),
      container,
    );

    expect(container.textContent).toContain("agent:research:main");
    expect(container.textContent).not.toContain("agent:main:main");
  });

  it("keeps session-derived insights scoped to the visible page when the page limit is hit", () => {
    const container = document.createElement("div");

    render(
      renderUsage(
        createUsageProps({
          data: {
            ...createUsageProps().data,
            sessionsLimitReached: true,
            totals: {
              input: 1_000,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 1_000,
              totalCost: 10,
              inputCost: 10,
              outputCost: 0,
              cacheReadCost: 0,
              cacheWriteCost: 0,
              missingCostEntries: 0,
            },
            aggregates: {
              messages: {
                total: 100,
                user: 50,
                assistant: 50,
                toolCalls: 0,
                toolResults: 0,
                errors: 0,
              },
              tools: { totalCalls: 0, uniqueTools: 0, tools: [] },
              byModel: [],
              byProvider: [],
              byAgent: [],
              byChannel: [],
              daily: [],
            },
            sessions: [
              {
                key: "agent:main:visible",
                agentId: "main",
                lastUpdated: Date.now(),
                usage: {
                  input: 10,
                  output: 0,
                  cacheRead: 0,
                  cacheWrite: 0,
                  totalTokens: 10,
                  totalCost: 0.1,
                  inputCost: 0.1,
                  outputCost: 0,
                  cacheReadCost: 0,
                  cacheWriteCost: 0,
                  missingCostEntries: 0,
                  messageCounts: {
                    total: 2,
                    user: 1,
                    assistant: 1,
                    toolCalls: 0,
                    toolResults: 0,
                    errors: 0,
                  },
                },
              } as UsageProps["data"]["sessions"][number],
            ],
          },
        }),
      ),
      container,
    );

    const messagesValue = container.querySelector(
      ".usage-overview-card .usage-summary-card--hero .usage-summary-value",
    );
    expect(messagesValue?.textContent?.trim()).toBe("2");
  });

  it("hides range-wide cost windows when a post-load filter is active", () => {
    const base = createUsageProps();
    const totals = {
      input: 100,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 100,
      totalCost: 1,
      inputCost: 1,
      outputCost: 0,
      cacheReadCost: 0,
      cacheWriteCost: 0,
      missingCostEntries: 0,
    };
    const data = {
      ...base.data,
      totals,
      costDaily: [{ ...totals, date: "2026-05-14" }],
    };
    const filterCases: Array<Partial<UsageProps["filters"]>> = [
      { query: "provider:openai" },
      { agentId: "main" },
      { selectedDays: ["2026-05-14"] },
      { selectedHours: [12] },
      { selectedSessions: ["agent:main:main"] },
    ];

    const unfiltered = document.createElement("div");
    render(renderUsage(createUsageProps({ data })), unfiltered);
    expect(unfiltered.querySelector(".cost-window-analysis")).not.toBeNull();

    for (const filterCase of filterCases) {
      const container = document.createElement("div");
      render(
        renderUsage(
          createUsageProps({
            data,
            filters: { ...base.filters, ...filterCase },
          }),
        ),
        container,
      );
      expect(container.querySelector(".cost-window-analysis")).toBeNull();
    }
  });
});
