/* @vitest-environment jsdom */

// K6 crew boot: window.PinkieCrew publishing and DOM behaviour through the bridge.
import { afterEach, describe, expect, it } from "vitest";
import { installPinkieCrew } from "./crew-boot.ts";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

function makeTarget(extra: Record<string, unknown> = {}) {
  const events: CustomEvent[] = [];
  const target: Record<string, unknown> = {
    document,
    dispatchEvent: (event: CustomEvent) => {
      events.push(event);
      return true;
    },
    ...extra,
  };
  return { target, events };
}

const family = [
  { key: "agent:a:1", title: "写报告", mode: "project", status: "running" },
  { key: "agent:b:2", title: "查资料", mode: "chat", status: "waiting" },
  { key: "agent:c:3", title: "收尾", mode: "chat", status: "done" },
];

describe("installPinkieCrew", () => {
  it("publishes window.PinkieCrew and Pinkie.crew with the injection's three functions", () => {
    const { target } = makeTarget();
    const crew = installPinkieCrew(target as never);
    expect(target.PinkieCrew).toBe(crew);
    expect((target.Pinkie as { crew: unknown }).crew).toBe(crew);
    expect(typeof crew?.render).toBe("function");
    expect(typeof crew?.summarize).toBe("function");
    expect(typeof crew?.clear).toBe("function");
  });

  it("summarize orders waiting first and words the label in Pinkie voice", () => {
    const crew = installPinkieCrew(makeTarget().target as never);
    const summary = crew?.summarize(family);
    expect(summary?.rows.map((row) => row.status)).toEqual(["waiting", "running", "done"]);
    expect(summary?.busy).toBe(2);
    expect(summary?.label).toBe("碧琪分头在忙 · 1/3 回来了");
    expect(crew?.summarize([]).label).toBe("");
  });

  it("uses the Metre vocabulary when data-laolao-mode is metre", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const crew = installPinkieCrew(makeTarget().target as never);
    expect(crew?.summarize(family).label).toBe("3 个声部 · 1 个已交回");
  });

  it("renders a strip into the composer, opens a session on click, and clear removes it", () => {
    const { target, events } = makeTarget();
    const crew = installPinkieCrew(target as never);
    const composer = document.createElement("div");
    document.body.append(composer);
    crew?.render(composer, family, "agent:main:x");
    const strip = document.querySelector(".pinkie-crew");
    expect(strip).not.toBeNull();
    expect(document.querySelectorAll(".pinkie-crew__one")).toHaveLength(3);
    (document.querySelector(".pinkie-crew__one") as HTMLElement).click();
    expect(events[0].type).toBe("pinkie:open-session-in-mode");
    expect(events[0].detail).toEqual({ sessionKey: "agent:b:2" });
    crew?.clear();
    expect(document.querySelector(".pinkie-crew.is-leaving, .pinkie-crew")).toBeNull();
  });

  it("is inert when a legacy PinkieCrew already exists or there is no document", () => {
    const legacy = {};
    const { target } = makeTarget({ PinkieCrew: legacy });
    expect(installPinkieCrew(target as never)).toBeNull();
    expect(target.PinkieCrew).toBe(legacy);
    expect(installPinkieCrew({})).toBeNull();
  });
});
