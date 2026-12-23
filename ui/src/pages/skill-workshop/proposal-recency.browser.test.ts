/// <reference types="vite/client" />

import { render } from "lit";
import { expect, it, vi } from "vitest";
import { cdp } from "vitest/browser";
import {
  createSkillWorkshopState,
  loadSkillWorkshopProposals,
  type SkillWorkshopContext,
} from "./proposals.ts";
import { renderSkillWorkshop } from "./view.ts";
import baseCss from "../../styles/base.css?raw";
import workshopCss from "../../styles/skill-workshop.css?raw";

const cases = [
  ["America/New_York", "2026-03-09T12:00:00-04:00", "2026-03-08T12:00:00-04:00"],
  ["America/New_York", "2026-11-02T12:00:00-05:00", "2026-11-01T12:00:00-05:00"],
  ["UTC", "2026-03-09T12:00:00Z", "2026-03-08T12:00:00Z"],
] as const;

it.each(cases)(
  "groups proposals from yesterday in %s at %s",
  async (timezoneId, now, yesterday) => {
    const session = cdp();
    await session.send("Emulation.setTimezoneOverride", { timezoneId });
    vi.setSystemTime(new Date(now));
    const container = document.createElement("main");
    const style = document.createElement("style");
    style.textContent = [baseCss, workshopCss].join("\n");
    document.head.append(style);
    document.body.append(container);
    try {
      const makeEntry = (id: string, title: string, updatedAt: string) => ({
        id,
        kind: "create",
        status: "pending",
        title,
        description: "Synthetic read-only proposal",
        skillName: title,
        skillKey: id,
        createdAt: updatedAt,
        updatedAt,
        scanState: "clean",
      });
      const todayEntry = makeEntry("today", "Today's item", now);
      const yesterdayEntry = makeEntry("yesterday", "Yesterday's item", yesterday);
      const request = vi.fn(async (method: string) => {
        if (method === "skills.proposals.list") {
          return { proposals: [todayEntry, yesterdayEntry] };
        }
        if (method === "skills.proposals.inspect") {
          return {
            record: {
              ...todayEntry,
              proposedVersion: "v1",
              target: { skillName: todayEntry.skillName, skillKey: todayEntry.skillKey },
            },
            content: "Synthetic preview only.",
          };
        }
        throw new Error("Unexpected request in read-only proposal test");
      });
      const state = createSkillWorkshopState();
      const context = {
        agentSelection: { state: { selectedId: "main" } },
        gateway: { snapshot: { client: { request }, connected: true, sessionKey: "global" } },
      } as unknown as SkillWorkshopContext;
      await loadSkillWorkshopProposals(state, context);
      const noop = () => {};
      render(
        renderSkillWorkshop({
          loading: state.skillWorkshopLoading,
          error: state.skillWorkshopError,
          inspectingKey: state.skillWorkshopInspectingKey,
          proposals: state.skillWorkshopProposals,
          selectedKey: state.skillWorkshopSelectedKey,
          statusFilter: "all",
          query: "",
          filePreviewKey: null,
          filePreviewQuery: "",
          queueWidth: 360,
          mode: "board",
          actionBusy: null,
          actionNotice: null,
          revisionKey: null,
          revisionDraft: "",
          assistantName: "Synthetic",
          workshopAgentName: "Synthetic",
          counts: { all: 2, pending: 2, applied: 0, rejected: 0, quarantined: 0, stale: 0 },
          onStatusFilterChange: noop,
          onQueryChange: noop,
          onFilePreviewQueryChange: noop,
          onQueueWidthChange: noop,
          onModeChange: noop,
          onSelect: noop,
          onPrev: noop,
          onNext: noop,
          onApply: noop,
          onRevise: noop,
          onReject: noop,
          onRevisionDraftChange: noop,
          onRevisionCancel: noop,
          onRevisionSubmit: noop,
          onPreviewFile: noop,
          onClosePreview: noop,
        }),
        container,
      );
      const rows = [...container.querySelectorAll<HTMLButtonElement>(".sw-queue__body .sw-row")];
      const groupFor = (label: string) => {
        const row = rows.find((button) => button.textContent?.includes(label));
        expect(row?.getBoundingClientRect().height).toBeGreaterThan(0);
        const heading = row?.previousElementSibling?.cloneNode(true) as Element | undefined;
        heading?.querySelector(".sw-queue__group-pill")?.remove();
        return heading?.textContent?.trim();
      };
      expect(request.mock.calls.map(([method]) => method)).toEqual([
        "skills.proposals.list",
        "skills.proposals.inspect",
      ]);
      expect(groupFor("Today's item")).toBe("Today");
      expect(groupFor("Yesterday's item")).toBe("Yesterday");
    } finally {
      container.remove();
      style.remove();
      vi.useRealTimers();
      await session.send("Emulation.setTimezoneOverride", { timezoneId: "" });
    }
  },
);
