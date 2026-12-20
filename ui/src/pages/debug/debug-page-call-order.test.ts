/* @vitest-environment jsdom */
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import "./debug-page.ts";

const oldMethod = "fixture.query.a";
const newMethod = "fixture.query.b";

function mountDebug() {
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (reason: Error) => void }
  >();
  const request = (method: string) => {
    if (method === oldMethod || method === newMethod) {
      return new Promise<unknown>((resolve, reject) => {
        pending.set(method, { resolve, reject });
      });
    }
    return Promise.resolve({});
  };
  const context = {
    basePath: "",
    gateway: {
      snapshot: {
        client: { request },
        connected: true,
        hello: { features: { methods: [oldMethod, newMethod] } },
      },
      eventLog: [],
      subscribe: () => () => undefined,
      subscribeEventLog: () => () => undefined,
    },
  } as unknown as ApplicationContext;
  const host = document.createElement("div");
  const provider = new ContextProvider(host, {
    context: applicationContext,
    initialValue: context,
  });
  provider.setValue(context);
  const page = document.createElement("openclaw-debug-page") as LitElement;
  host.append(page);
  document.body.append(host);
  return { page, pending };
}

async function callPair() {
  const { page, pending } = mountDebug();
  await page.updateComplete;
  const select = page.querySelector<HTMLSelectElement>("select")!;
  const card = select.closest(".card")!;
  const call = card.querySelector<HTMLButtonElement>("button.primary")!;
  for (const method of [oldMethod, newMethod]) {
    select.value = method;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await page.updateComplete;
    call.click();
  }
  return {
    page,
    oldCall: pending.get(oldMethod)!,
    newCall: pending.get(newMethod)!,
    result: () => card.querySelector("pre")?.textContent ?? null,
    error: () => card.querySelector(".callout.danger")?.textContent ?? null,
  };
}

async function paintResult(page: LitElement): Promise<void> {
  await Promise.resolve();
  await page.updateComplete;
}

afterEach(() => document.body.replaceChildren());

describe("manual diagnostic call result ownership", () => {
  it.each(["success", "failure"])(
    "keeps the latest success after a late %s",
    async (settlement) => {
      const { page, oldCall, newCall, result, error } = await callPair();
      newCall.resolve({ value: "new reply" });
      await paintResult(page);
      expect(result()).toContain("new reply");
      if (settlement === "success") {
        oldCall.resolve({ value: "old reply" });
      } else {
        oldCall.reject(new Error("old failure"));
      }
      await paintResult(page);
      expect(result()).toContain("new reply");
      expect(error()).toBeNull();
    },
  );

  it("shows the latest failure and does not mix in an earlier result", async () => {
    const { page, oldCall, newCall, result, error } = await callPair();
    newCall.reject(new Error("new failure"));
    await paintResult(page);
    expect(error()).toContain("new failure");
    oldCall.resolve({ value: "old reply" });
    await paintResult(page);
    expect(error()).toContain("new failure");
    expect(result()).toBeNull();
  });
});
