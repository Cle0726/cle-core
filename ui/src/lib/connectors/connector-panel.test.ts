/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConnectorPanel, type ConnectorPanelHandle } from "./connector-panel.ts";

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const servers = [
  { name: "files", enabled: true },
  { name: "second", enabled: true },
];
const snapshot = (flag: string) => ({
  catalog: [{ id: "files", config: { args: [flag] } }],
  servers,
});
const path = "/synthetic/example";
let panel: ConnectorPanelHandle | undefined;

function fixture() {
  const lists: ReturnType<typeof pending<unknown>>[] = [];
  const add = vi.fn(async (_params?: Record<string, unknown>) => {
    throw new Error("Synthetic add intercepted");
  });
  panel = createConnectorPanel({
    doc: document,
    request: async (method, params) => {
      if (method === "pinkie.connectors.list") {
        const request = pending<unknown>();
        lists.push(request);
        return request.promise;
      }
      if (method === "pinkie.connectors.toggle") {
        return {};
      }
      if (method === "pinkie.connectors.save") {
        return add(params);
      }
      throw new Error(`Unexpected method: ${method}`);
    },
  });
  panel.mount(document.body);
  const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
  const open = () => {
    button('button[data-id="files"]').click();
    const input = document.querySelector<HTMLInputElement>(".pk-cap__sheet input")!;
    input.value = path;
    return input;
  };
  const submit = () => button(".pk-cap__sheet .pk-cap__actions button").click();
  const ready = () =>
    expect.poll(() => button(".pk-cap__sheet .pk-cap__actions button").disabled).toBe(false);
  const blocked = async () => {
    // Drain the completed fixture request and its UI continuations before retrying.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    submit();
    await ready();
    expect(document.querySelector(".pk-cap__sheet .pk-cap__status")?.textContent).toBe(
      "列表还没读到，稍等再试。",
    );
    expect(add).not.toHaveBeenCalled();
  };
  const refresh = async (name: string) => {
    const n = lists.length;
    button(`[data-name="${name}"] [role="switch"]`).click();
    await expect.poll(() => lists.length).toBe(n + 1);
    return lists[n];
  };
  return { lists, add, open, submit, ready, blocked, refresh };
}

afterEach(() => {
  panel?.dispose();
  panel = undefined;
  document.body.replaceChildren();
});

describe("connector catalog at submit time", () => {
  it("retains the folder form and uses the newly arrived recipe and unique name once", async () => {
    const f = fixture();
    const input = f.open();
    await f.blocked();
    const current = snapshot("current option");
    f.lists[0].resolve(current);
    await expect.poll(() => document.querySelectorAll("[data-name]").length).toBe(2);
    f.submit();
    f.submit();
    await f.ready();
    expect(f.add).toHaveBeenCalledTimes(1);
    expect(f.add).toHaveBeenCalledWith({
      name: "files-2",
      config: { args: ["current option", path] },
    });
    expect(input.value).toBe(path);
    expect(current.catalog[0].config.args).toEqual(["current option"]);
  });

  it("does not relax the folder validation when the recipe arrives", async () => {
    const f = fixture();
    const input = f.open();
    input.value = "relative/path";
    f.lists[0].resolve(snapshot("current option"));
    await expect.poll(() => document.querySelectorAll("[data-name]").length).toBe(2);
    f.submit();
    await f.ready();
    expect(f.add).not.toHaveBeenCalled();
    expect(document.querySelector(".pk-cap__sheet .pk-cap__status")?.textContent).toBe(
      "选一个文件夹，或者贴完整路径。",
    );
  });

  it("does not reuse a saved recipe during refresh, after failure, or after withdrawal", async () => {
    const f = fixture();
    f.lists[0].resolve(snapshot("old option"));
    await expect.poll(() => document.querySelectorAll("[data-name]").length).toBe(2);
    const input = f.open();
    const older = await f.refresh("files");
    await f.blocked();
    const newer = await f.refresh("second");
    newer.reject(new Error("Simulated list failure"));
    await f.blocked();
    older.resolve(snapshot("stale option"));
    await f.blocked();
    const withdrawn = await f.refresh("files");
    withdrawn.resolve({ catalog: [], servers });
    await f.blocked();
    const malformed = await f.refresh("files");
    malformed.resolve({ catalog: [{ id: "files", config: null }], servers });
    await f.blocked();
    const latest = await f.refresh("files");
    latest.resolve({
      ...snapshot("new option"),
      servers: [...servers, { name: "latest", enabled: true }],
    });
    await expect.poll(() => document.querySelector("[data-name=latest]")).not.toBeNull();
    f.submit();
    await f.ready();
    expect(f.add).toHaveBeenCalledTimes(1);
    expect(f.add).toHaveBeenCalledWith({ name: "files-2", config: { args: ["new option", path] } });
    expect(input.value).toBe(path);
  });
});

describe("custom connector panel", () => {
  it("rejects non-object JSON before saving and keeps the form usable after correction", async () => {
    const f = fixture();
    f.lists[0].resolve(snapshot("current"));
    await expect.poll(() => document.querySelectorAll("[data-name]").length).toBe(2);
    document.querySelector<HTMLButtonElement>('button[data-id="custom"]')!.click();
    const config = document.querySelector<HTMLTextAreaElement>(".pk-cap__more textarea")!;
    for (const invalid of ["null", "[]", "1", "bad json"]) {
      config.value = invalid;
      f.submit();
      await f.ready();
      expect(f.add).not.toHaveBeenCalled();
      expect(document.querySelector(".pk-cap__sheet .pk-cap__status")?.textContent).toContain(
        "有效的 JSON",
      );
    }
    config.value = JSON.stringify({ url: "https://tools.second.test/mcp" });
    f.submit();
    await f.ready();
    expect(f.add).toHaveBeenCalledExactlyOnceWith({
      name: "second-2",
      config: { url: "https://tools.second.test/mcp" },
    });
  });

  it("renders the plug SVG header icon and delegates to Pinkie.pageTools.putIcon when present", () => {
    fixture();
    const icon = document.querySelector("#pinkie-connectors .pinkie-user-settings__icon");
    expect(icon?.textContent).toBe("");
    const svg = icon?.querySelector("svg.pinkie-page-mark");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(
      "M8 3v5m8-5v5M5 8h14v2a7 7 0 0 1-14 0Zm7 9v5",
    );

    panel?.dispose();
    panel = undefined;
    document.body.replaceChildren();

    const win = window as unknown as Record<string, unknown>;
    const prevPinkie = win.Pinkie;
    const putIcon = vi.fn((host: Element, name: string) => {
      host.setAttribute("data-icon-name", name);
    });
    win.Pinkie = { pageTools: { putIcon } };
    try {
      fixture();
      const delegated = document.querySelector("#pinkie-connectors .pinkie-user-settings__icon");
      expect(putIcon).toHaveBeenCalledWith(delegated, "plug");
      expect(delegated?.getAttribute("data-icon-name")).toBe("plug");
    } finally {
      if (prevPinkie === undefined) {
        delete win.Pinkie;
      } else {
        win.Pinkie = prevPinkie;
      }
    }
  });
});
