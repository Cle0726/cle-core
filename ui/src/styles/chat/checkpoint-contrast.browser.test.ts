import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { renderMessageGroup } from "../../pages/chat/components/chat-message.ts";
import "./grouped.css";
import "./message-actions.css";
import "../boot/755-session-cards.css";
import "./checkpoint.css";
import checkpointCss from "./checkpoint.css?raw";

const root = document.documentElement;
let host: HTMLElement | undefined;
let shellStyle: HTMLStyleElement | undefined;

afterEach(() => {
  host?.remove();
  shellStyle?.remove();
  for (const key of ["data-laolao-mode", "data-pinkie-night", "data-theme-mode"]) {
    root.removeAttribute(key);
  }
  root.style.removeProperty("--metre-muted");
});

function fixture(legacy: boolean) {
  shellStyle = document.createElement("style");
  shellStyle.textContent = `
    code { background: #fff3a0; }
    html[data-theme-mode="dark"] .laolao-modal {
      background: linear-gradient(145deg, rgba(255, 252, 253, .86), rgba(253, 240, 246, .74));
    }
    ${
      legacy
        ? `
      .pinkie-ckpt-modal .pinkie-ckpt-file__note { color: #765064; }
      html[data-pinkie-night] .pinkie-ckpt-modal .pinkie-ckpt-file__note { color: #c4afbb; }
      html[data-laolao-mode="metre"] .pinkie-ckpt-modal .pinkie-ckpt-file__note { color: var(--metre-muted, #77736b); }
    `
        : ""
    }
  `;
  document.head.append(shellStyle);
  host = document.createElement("section");
  host.className = "laolao-modal pinkie-ckpt-modal";
  host.innerHTML = `<ul class="pinkie-ckpt-group__list"><li class="pinkie-ckpt-file">
    <code class="pinkie-ckpt-file__path">demo.txt</code>
    <span class="pinkie-ckpt-file__note">本轮新增</span>
  </li></ul>`;
  document.body.append(host);
  return {
    path: host.querySelector<HTMLElement>(".pinkie-ckpt-file__path")!,
    note: host.querySelector<HTMLElement>(".pinkie-ckpt-file__note")!,
  };
}

function luminance(hex: string) {
  const rgb = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  return rgb.reduce(
    (sum, v, i) =>
      sum +
      ([0.2126, 0.7152, 0.0722][i] ?? 0) *
        (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
    0,
  );
}
const contrast = (a: string, b: string) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

it.each([false, true])(
  "keeps exact opaque notes and readable paths with legacy CSS = %s",
  (legacy) => {
    const { path, note } = fixture(legacy);
    root.setAttribute("data-laolao-mode", "chat");
    root.setAttribute("data-theme-mode", "dark");
    for (const night of [false, true]) {
      root.toggleAttribute("data-pinkie-night", night);
      const noteStyle = getComputedStyle(note);
      const pathStyle = getComputedStyle(path);
      expect(noteStyle.opacity).toBe("1");
      expect(noteStyle.color).toBe(night ? "rgb(196, 175, 187)" : "rgb(118, 80, 100)");
      expect(pathStyle.backgroundColor).toBe(
        night ? "rgba(255, 235, 245, 0.08)" : "rgba(96, 50, 73, 0.06)",
      );
      expect(pathStyle.borderTopLeftRadius).toBe("5px");
      const box = getComputedStyle(host!);
      if (night) {
        expect(box.backgroundImage).toBe("none");
        expect(box.backgroundColor).toBe("rgb(42, 32, 39)");
        expect(contrast("#c4afbb", "#2a2027")).toBeGreaterThanOrEqual(7.4);
      } else {
        expect(box.backgroundImage).toMatch(/rgb\(255, 252, 253\).*rgb\(253, 240, 246\)/);
        for (const background of ["#fffcfd", "#fdf0f6", "#fae2ef", "#f3d6e5"]) {
          expect(contrast("#765064", background)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    root.removeAttribute("data-pinkie-night");
    root.setAttribute("data-laolao-mode", "metre");
    root.style.setProperty("--metre-muted", "#657584");
    expect(getComputedStyle(note).color).toBe("rgb(101, 117, 132)");
  },
);

it("matches the legacy checkpoint order and keeps the button at the end of the actual assistant footer", () => {
  root.setAttribute("data-laolao-mode", "chat");
  host = document.createElement("section");
  host.style.width = "720px";
  document.body.append(host);
  render(
    renderMessageGroup(
      {
        kind: "group",
        key: "fixture-group",
        role: "assistant",
        timestamp: 1,
        isStreaming: false,
        messages: [
          {
            key: "msg:assistant:1:0",
            message: {
              role: "assistant",
              content: "Fixture answer",
              timestamp: 1,
              __openclaw: { id: "a1" },
            },
          },
        ],
      },
      {
        showReasoning: false,
        sessionKey: "agent:main:main",
        checkpoint: { targets: new Map([["a1", 1]]), busy: false, open: vi.fn() },
      },
    ),
    host,
  );
  const actions = host.querySelector<HTMLElement>(
    ".chat-group.assistant .chat-group-footer-actions",
  )!;
  const checkpoint = actions.querySelector<HTMLElement>(".pinkie-ckpt")!;
  const button = checkpoint.querySelector<HTMLButtonElement>(".pinkie-ckpt__btn")!;
  const siblingActions = Array.from(actions.children).filter((item) => item !== checkpoint);
  expect(siblingActions.length).toBeGreaterThan(0);
  expect(actions.lastElementChild).toBe(checkpoint);
  expect(getComputedStyle(actions).display).toBe("flex");
  button.focus();
  expect(getComputedStyle(checkpoint).opacity).toBe("1");
  const nativeOrder = getComputedStyle(checkpoint).order;
  const nativeBounds = checkpoint.getBoundingClientRect().toJSON();
  expect(nativeBounds.width).toBeGreaterThan(0);
  for (const action of siblingActions) {
    expect(checkpoint.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      action.getBoundingClientRect().right,
    );
  }
  // Exact rule from the Product injection, loaded after Core during coexistence.
  shellStyle = document.createElement("style");
  shellStyle.textContent = ".chat-group.assistant .chat-group-footer .pinkie-ckpt { order:1; }";
  document.head.append(shellStyle);
  expect(getComputedStyle(checkpoint).order).toBe("1");
  expect(nativeOrder).toBe("1");
  expect(checkpoint.getBoundingClientRect().toJSON()).toEqual(nativeBounds);
});

it("keeps checkpoint ordering independent of the common fork CSS selectors", () => {
  const selectors = [...checkpointCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selector]) => selector,
  );
  expect(selectors.filter((selector) => selector.includes(".pinkie-fork-action"))).toEqual([]);
});

it.each([820, 1280])(
  "keeps the fork action before the checkpoint independent of producer mount order at %ipx",
  (width) => {
    root.setAttribute("data-laolao-mode", "chat");
    host = document.createElement("section");
    host.style.width = `${width - 100}px`;
    document.body.append(host);
    render(
      renderMessageGroup(
        {
          kind: "group",
          key: "fixture-fork-checkpoint",
          role: "assistant",
          timestamp: 1,
          isStreaming: false,
          messages: [
            {
              key: "msg:assistant:1:0",
              message: {
                role: "assistant",
                content: "Fixture answer",
                timestamp: 1,
                __openclaw: { id: "a1" },
              },
            },
          ],
        },
        {
          showReasoning: false,
          sessionKey: "agent:main:main",
          checkpoint: { targets: new Map([["a1", 1]]), busy: false, open: vi.fn() },
        },
      ),
      host,
    );
    const actions = host.querySelector<HTMLElement>(".chat-group-footer-actions")!;
    const checkpoint = actions.querySelector<HTMLElement>(".pinkie-ckpt")!;
    const button = checkpoint.querySelector<HTMLButtonElement>(".pinkie-ckpt__btn")!;
    const fork = document.createElement("button");
    fork.className = "pinkie-fork-action pinkie-card-action";
    fork.textContent = "从这里分出去";
    actions.insertBefore(fork, checkpoint);
    button.focus();
    // Both independent legacy producers originally mounted the fork first.
    // Use that measured layout as the reference for native's reversed mount.
    const legacyBounds = [fork, checkpoint].map((item) => item.getBoundingClientRect().toJSON());
    expect(legacyBounds[0].right).toBeLessThanOrEqual(legacyBounds[1].left);
    expect(getComputedStyle(checkpoint).order).toBe("1");
    // Native checkpoint renders with the message before the session-card runtime
    // appends its fork action, and asynchronous legacy coexistence can do so too.
    actions.append(fork);
    expect(actions.lastElementChild).toBe(fork);
    expect(getComputedStyle(fork).order).toBe("1");
    expect([fork, checkpoint].map((item) => item.getBoundingClientRect().toJSON())).toEqual(
      legacyBounds,
    );
    expect(getComputedStyle(checkpoint).opacity).toBe("1");
    expect(getComputedStyle(checkpoint).order).toBe("2");
    fork.remove();
    expect(getComputedStyle(checkpoint).order).toBe("1");
  },
);
