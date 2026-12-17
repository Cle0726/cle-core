/* @vitest-environment jsdom */
import { render } from "lit";
import { expect, it } from "vitest";
import { FocusManager } from "../a11y/focus-manager.ts";
import { renderScenario } from "../components/metre-app-scenario.ts";
import { resolveScenarioFromQuery } from "./scenario-app-adapter.ts";

it("shows a named voice and its pre-disconnect status exactly once in mw-offline-recover", async () => {
  const snapshot = resolveScenarioFromQuery("?scenario=mw-offline-recover")!;
  const container = document.createElement("div");
  document.body.append(container);
  try {
    const home = { catStatus: "idle", guideText: "" } as const;
    render(renderScenario(snapshot, new FocusManager(), home, "dock"), container);

    const banner = container.querySelector("metre-offline-banner")!;
    await banner.updateComplete;
    const parts = banner.shadowRoot!.querySelectorAll(".voice-part");
    expect(parts).toHaveLength(1);
    expect(parts[0]!.getAttribute("data-was-playing")).toBe("true");

    const name = snapshot.offline!.voiceHintZh.trim();
    const text = parts[0]!.textContent!.trim();
    expect(name).not.toBe("");
    expect(text.match(/断线前在奏/g)).toHaveLength(1);
    expect(text).toBe(`${name} · 断线前在奏`);
  } finally {
    container.remove();
  }
});
