import { afterEach, expect, it } from "vitest";
import "./checkpoint.css";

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
