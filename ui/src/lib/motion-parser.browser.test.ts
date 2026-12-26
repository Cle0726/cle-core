import { expect, it } from "vitest";
import source from "../../index.html?raw";
import { installPinkieMotion, type PinkieMotionApi } from "./motion-boot.ts";

it.each([null, "metre"] as const)(
  "real parser retains early motion ownership (%s)",
  async (mode) => {
    const frame = document.createElement("iframe");
    const setup = `<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:">
    <script>
      Object.defineProperty(window, "localStorage", {value:{getItem(key){return key === "pinkie.motion.reduce.v1" ? "0" : null;}}});
      Object.defineProperty(window, "sessionStorage", {value:{getItem(key){return key === "laolao:mode-handoff" ? ${JSON.stringify(mode ? JSON.stringify({ mode, progress: 93 }) : null)} : null;}}});
    </script>`;
    const capture = `<script>
    const motion = window.PinkieMotion;
    const fill = document.createElement("div");
    const label = document.createElement("span");
    const bar = document.createElement("div");
    const image = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='2'%20height='2'%3E%3C/svg%3E";
    const pending = motion.preload(image);
    motion.progress(fill,label,bar,76);
    window.motionReader = {motion,fill,label,bar,image,pending,progress:motion.progress,preload:motion.preload};
    document.documentElement.dataset.parserMotionReady = "yes";
  </script>`;
    frame.srcdoc = source
      .replace("<html ", '<html data-pinkie-native-glass="1" ')
      .replace("<head>", "<head>" + setup)
      .replace("<openclaw-app>", capture + "<openclaw-app>")
      // Withhold the deferred native entry while inspecting actual parser DOM.
      .replace('<script type="module" src="/src/main.ts"></script>', "");
    document.body.append(frame);
    try {
      await expect
        .poll(() => frame.contentDocument?.documentElement.dataset.parserMotionReady)
        .toBe("yes");
      const win = frame.contentWindow! as unknown as Record<string, unknown>;
      const reader = win.motionReader as {
        motion: PinkieMotionApi;
        progress: PinkieMotionApi["progress"];
        preload: PinkieMotionApi["preload"];
        fill: HTMLElement;
        label: HTMLElement;
        bar: HTMLElement;
        image: string;
        pending: Promise<boolean>;
      };
      expect(reader.motion).toBe(win.PinkieMotion);
      expect(reader.label.textContent).toBe("76%");
      expect(reader.fill.style.transform).toBe("scaleX(0.76)");
      if (mode) {
        expect(frame.contentDocument?.getElementById("laolao-splash-percentage")?.textContent).toBe(
          "93%",
        );
      }
      const native = installPinkieMotion(win)!;
      expect(native).toBe(reader.motion);
      expect(native.preload(reader.image)).toBe(reader.pending);
      expect(reader.preload(reader.image)).toBe(reader.pending);
      expect(await reader.pending).toBe(true);
      expect(native.progress(reader.fill, reader.label, reader.bar, 5)).toBe(76);
      expect(reader.progress(reader.fill, reader.label, reader.bar, 90)).toBe(90);
      expect(native.progress(reader.fill, reader.label, reader.bar, 10)).toBe(90);
      expect(reader.bar.getAttribute("aria-valuenow")).toBe("90");
      expect(installPinkieMotion(win)).toBeNull();
    } finally {
      frame.remove();
    }
  },
);
