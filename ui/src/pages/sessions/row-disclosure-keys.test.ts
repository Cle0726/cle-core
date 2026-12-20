/* @vitest-environment jsdom */

import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionsListResult } from "../../api/types.ts";
import { renderSessions, type SessionsProps } from "./view.ts";

function buildResult(
  session: SessionsListResult["sessions"][number],
  defaults?: Partial<SessionsListResult["defaults"]>,
): SessionsListResult {
  return {
    ts: Date.now(),
    path: "(multiple)",
    count: 1,
    defaults: { modelProvider: null, model: null, contextTokens: null, ...defaults },
    sessions: [session],
  };
}

function buildProps(result: SessionsListResult): SessionsProps {
  return {
    loading: false,
    result,
    error: null,
    activeMinutes: "",
    limit: "120",
    includeGlobal: false,
    includeUnknown: false,
    showArchived: false,
    mainKey: "main",
    basePath: "",
    searchQuery: "",
    agentIdentityById: {},
    sortColumn: "updated",
    sortDir: "desc",
    groupBy: "none",
    knownCategories: [],
    page: 0,
    pageSize: 10,
    selectedKeys: new Set<string>(),
    expandedSessionKey: null,
    checkpointItemsByKey: {},
    checkpointLoadingKey: null,
    checkpointBusyKey: null,
    checkpointErrorByKey: {},
    onFiltersChange: () => undefined,
    onClearFilters: () => undefined,
    onSearchChange: () => undefined,
    onSortChange: () => undefined,
    onGroupByChange: () => undefined,
    onAssignCategory: () => undefined,
    onRequestNewCategory: () => undefined,
    onPageChange: () => undefined,
    onPageSizeChange: () => undefined,
    onRefresh: () => undefined,
    onPatch: () => undefined,
    onToggleSelect: () => undefined,
    onSelectPage: () => undefined,
    onDeselectPage: () => undefined,
    onDeselectAll: () => undefined,
    onDeleteSelected: () => undefined,
    onFork: () => undefined,
    onToggleDetails: () => undefined,
    onBranchFromCheckpoint: () => undefined,
    onRestoreCheckpoint: () => undefined,
  };
}

const session = "agent:main:synthetic-session";

function mountDisclosure() {
  const container = document.createElement("div");
  document.body.append(container);
  const onToggleDetails = vi.fn();
  const onSelect = vi.fn();
  render(
    renderSessions({
      ...buildProps(
        buildResult({
          key: session,
          kind: "direct",
          updatedAt: 1,
          totalTokens: 42,
        }),
      ),
      onToggleDetails,
      onToggleSelect: onSelect,
    }),
    container,
  );
  const row = container.querySelector<HTMLTableRowElement>(".session-data-row")!;
  const disclosure = row.querySelector<HTMLButtonElement>(".session-details-toggle")!;
  return { row, disclosure, onToggleDetails, onSelect };
}

function keydown(target: Element, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => document.body.replaceChildren());

describe("session details activation keys", () => {
  it.each(["Enter", " "])("opens once from the row while %j is held", (key) => {
    const { row, onToggleDetails } = mountDisclosure();
    expect(keydown(row, key).defaultPrevented).toBe(true);
    expect(keydown(row, key, { repeat: true }).defaultPrevented).toBe(true);
    expect(onToggleDetails).toHaveBeenCalledExactlyOnceWith(session);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("ignores IME Enter %j", (options) => {
    const { row, onToggleDetails } = mountDisclosure();
    expect(keydown(row, "Enter", options).defaultPrevented).toBe(false);
    expect(onToggleDetails).not.toHaveBeenCalled();
  });

  it.each(["Enter", " "])(
    "suppresses native repeated %j activation on the detail button only",
    (key) => {
      const { row, disclosure, onToggleDetails, onSelect } = mountDisclosure();
      expect(keydown(disclosure, key).defaultPrevented).toBe(false);
      expect(keydown(disclosure, key, { repeat: true }).defaultPrevented).toBe(true);
      expect(onToggleDetails).not.toHaveBeenCalled();
      disclosure.click();
      expect(onToggleDetails).toHaveBeenCalledExactlyOnceWith(session);

      const checkbox = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      expect(keydown(checkbox, key, { repeat: true }).defaultPrevented).toBe(false);
      checkbox.click();
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(session);
      expect(onToggleDetails).toHaveBeenCalledTimes(1);
    },
  );
});
