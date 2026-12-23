/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { install } from "./562-workbench-shell.ts";

const owner = "__pinkieWorkbench";
const scripts: HTMLScriptElement[] = [];
let dispose: (() => void) | undefined;
const nativeCount = () => document.querySelectorAll('.pk-wb[role="application"]').length;

function script(type = "", src = "/laolao-workbench.js?rev=fixture") {
  const tag = document.createElement("script");
  tag.defer = true;
  tag.src = src;
  if (type) {
    tag.type = type;
  }
  document.head.append(tag);
  scripts.push(tag);
  return tag;
}

beforeEach(() => {
  document.body.innerHTML = '<main class="content content--chat"></main>';
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  for (const tag of scripts.splice(0)) {
    tag.remove();
  }
  Reflect.deleteProperty(window, owner);
  document.body.replaceChildren();
});

describe("workbench boot ownership", () => {
  it("mounts native immediately without an active legacy tag", () => {
    dispose = install();
    expect(nativeCount()).toBe(1);
    expect(document.querySelector('script[src*="monaco"]')).toBeNull();
  });

  it("leaves a deferred legacy tag in charge before and after its load", () => {
    const tag = script();
    dispose = install();
    expect(nativeCount()).toBe(0);
    tag.dispatchEvent(new Event("load"));
    expect(nativeCount()).toBe(0);
  });

  it("ignores a disabled legacy tag", () => {
    script("application/x-pinkie-legacy");
    dispose = install();
    expect(nativeCount()).toBe(1);
  });

  it("falls back only after the active tag errors, and mounts once", () => {
    const tag = script();
    const unrelated = script("", "/unrelated.js");
    dispose = install();
    unrelated.dispatchEvent(new Event("error"));
    expect(nativeCount()).toBe(0);
    tag.dispatchEvent(new Event("error"));
    tag.dispatchEvent(new Event("error"));
    expect(nativeCount()).toBe(1);
  });

  it("does not fall back if the legacy owner appeared before the error", () => {
    const tag = script();
    dispose = install();
    Reflect.set(window, owner, {});
    tag.dispatchEvent(new Event("error"));
    expect(nativeCount()).toBe(0);
  });

  it("does not mount on an error after disposal", () => {
    const tag = script();
    dispose = install();
    dispose?.();
    tag.dispatchEvent(new Event("error"));
    expect(nativeCount()).toBe(0);
  });

  it("waits for any other active legacy tag", () => {
    const first = script();
    const remaining = script("", "/laolao-workbench.js?rev=retry");
    dispose = install();
    first.dispatchEvent(new Event("error"));
    expect(nativeCount()).toBe(0);
    remaining.dispatchEvent(new Event("error"));
    expect(nativeCount()).toBe(1);
  });
});
