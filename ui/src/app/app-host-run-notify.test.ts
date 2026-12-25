import { expect, it, vi } from "vitest";
import { decideRunNotifyOwner } from "../pages/chat/run-notify-global.ts";
import "./app-host.ts";

// Run the real application root on a direct route, but do not dial a real gateway.
vi.mock("./bootstrap.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("./bootstrap.ts")>();
  return {
    ...original,
    bootstrapApplication: () => ({ ...original.bootstrapApplication(), start: async () => {} }),
  };
});

it("announces an offline final on cold Settings without first mounting a chat pane", async () => {
  const path = location.pathname + location.search + location.hash;
  const title = document.title;
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const notify = vi.fn();
  vi.stubGlobal("pywebview", { api: { notify } });
  const app = document.createElement("openclaw-app");
  try {
    history.replaceState(null, "", "/settings/general");
    document.title = "Super Pinkie";
    document.body.append(app);
    decideRunNotifyOwner();
    expect(document.querySelector("openclaw-chat-pane")).toBeNull();
    const detail = {
      sessionKey: "agent:project:dashboard:aaa",
      runId: "cold-settings-offline",
      outcome: "done",
      text: "Done",
      startedAt: Date.now() - 91_000,
    };
    for (let i = 0; i < 2; i++) {
      window.dispatchEvent(new CustomEvent("pinkie:run-recovered", { detail }));
    }
    expect(document.title).toBe("✓ Super Pinkie");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ sessionKey: detail.sessionKey }));
  } finally {
    app.remove();
    hidden.mockRestore();
    vi.unstubAllGlobals();
    document.title = title;
    history.replaceState(null, "", path);
  }
});
