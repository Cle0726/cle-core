import { afterEach, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { installClassicShell } from "./classic-shell-boot.ts";

let shell: ReturnType<typeof installClassicShell>;

afterEach(() => {
  shell?.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

// Deliver genuine MutationObserver records before advancing the animation frame that
// batches shell renders. No explicit render() or unrelated window event should be needed.
async function nextFrame() {
  await Promise.resolve();
  vi.advanceTimersToNextFrame();
  await Promise.resolve();
}

it.each(["sidebar-footer-bar", "sidebar-footer-actions"])(
  "regroups late controls inside .%s on a non-chat shell",
  async (footerClass) => {
    vi.useFakeTimers();
    vi.stubGlobal("Pinkie", { domWatch: DOM_WATCH_API });
    document.body.innerHTML = `<main class="shell"><div class="sidebar-shell__footer"><div class="${footerClass}"></div></div></main>`;
    const bar = document.querySelector<HTMLElement>(`.${footerClass}`)!;
    shell = installClassicShell();
    await nextFrame();
    await nextFrame();
    const more = bar.querySelector<HTMLButtonElement>(".laolao-footer-more")!;
    expect(more.hidden).toBe(true);

    const memory = document.createElement("button");
    memory.className = "laolao-memory-entry";
    bar.append(memory);
    await nextFrame();
    expect(memory.dataset.laolaoFooterSecondary).toBe("1");
    expect(more.hidden).toBe(false);

    memory.remove();
    await nextFrame();
    expect(more.hidden).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it.each(["direct", "subtree"])(
  "releases ownership before a newly inserted legacy script evaluates (%s)",
  async (kind) => {
    vi.useFakeTimers();
    vi.stubGlobal("Pinkie", { domWatch: DOM_WATCH_API });
    document.body.innerHTML =
      '<main class="shell"><div class="sidebar-shell__footer"><div class="sidebar-footer-bar"></div></div></main>';
    shell = installClassicShell();
    await nextFrame();
    await nextFrame();
    const more = document.querySelector(".laolao-footer-more")!;
    const script = document.createElement("script");
    script.src = "/laolao-classic-shell.js?v=test";
    const container = document.createElement("div");
    if (kind === "subtree") container.append(script);
    document.body.append(kind === "subtree" ? container : script);
    // A fetched classic script can check the global before the next animation frame.
    await Promise.resolve();
    expect(Reflect.get(window, "Pinkie").classicShell).toBeUndefined();
    expect(more.isConnected).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("ignores a legacy script removed again before the mutation is delivered", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("Pinkie", { domWatch: DOM_WATCH_API });
  shell = installClassicShell();
  await nextFrame();
  const script = document.createElement("script");
  script.src = "/laolao-classic-shell.js";
  document.body.append(script);
  script.remove();
  await nextFrame();
  expect(Reflect.get(window, "Pinkie").classicShell).toBe(shell?.publicApi);
});

it.each(["restore", "dispose", "foreign"] as const)(
  "after a failed legacy script is withdrawn: %s",
  async (outcome) => {
    vi.useFakeTimers();
    const pinkie: { domWatch: typeof DOM_WATCH_API; classicShell?: unknown } = {
      domWatch: DOM_WATCH_API,
    };
    vi.stubGlobal("Pinkie", pinkie);
    document.body.innerHTML =
      '<main class="shell"><div class="sidebar-shell__footer"><div class="sidebar-footer-bar"><button class="laolao-memory-entry">Memory</button></div></div></main>';
    const activated = vi.fn();
    document.querySelector(".laolao-memory-entry")!.addEventListener("click", activated);
    shell = installClassicShell();
    await nextFrame();
    await nextFrame();
    const originalApi = shell!.publicApi;
    const script = document.createElement("script");
    script.src = "/laolao-classic-shell.js?v=failing";
    script.onerror = () => {
      script.remove();
    };
    document.body.append(script);
    await Promise.resolve();
    expect(pinkie.classicShell).toBeUndefined();

    const foreign = {};
    script.dispatchEvent(new Event("error"));
    if (outcome === "dispose") shell!.dispose();
    if (outcome === "foreign") pinkie.classicShell = foreign;
    await vi.advanceTimersByTimeAsync(40);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await nextFrame();
    const more = document.querySelector<HTMLButtonElement>(".laolao-footer-more");
    if (outcome === "restore") {
      expect(pinkie.classicShell).toBe(originalApi);
      expect(more?.hidden).toBe(false);
      more!.click();
      document.querySelector<HTMLButtonElement>('[data-action="memory"]')!.click();
      expect(activated).toHaveBeenCalledTimes(1);
      shell!.dispose();
      expect(pinkie.classicShell).toBeUndefined();
      expect(document.querySelector(".laolao-footer-more")).toBeNull();
    } else {
      expect(pinkie.classicShell).toBe(outcome === "foreign" ? foreign : undefined);
      expect(more).toBeNull();
    }
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("keeps following the loader when a failed script is replaced by a retry", async () => {
  vi.useFakeTimers();
  const pinkie: { domWatch: typeof DOM_WATCH_API; classicShell?: unknown } = {
    domWatch: DOM_WATCH_API,
  };
  vi.stubGlobal("Pinkie", pinkie);
  shell = installClassicShell();
  await nextFrame();
  const first = document.createElement("script");
  const second = document.createElement("script");
  first.src = second.src = "/laolao-classic-shell.js";
  first.onerror = () => {
    first.replaceWith(second);
  };
  document.body.append(first);
  await Promise.resolve();
  first.dispatchEvent(new Event("error"));
  await vi.advanceTimersByTimeAsync(5);
  expect(pinkie.classicShell).toBeUndefined(); // The replacement may still succeed.
  second.dispatchEvent(new Event("error")); // Its loader leaves the failed tag in place.
  await vi.advanceTimersByTimeAsync(40);
  expect(pinkie.classicShell).toBe(shell!.publicApi);
  expect(vi.getTimerCount()).toBe(0);
});
