import { expect, it } from "vitest";
import source from "../../../index.html?raw";
import splash from "../../styles/boot/748-splash.css?inline";
import metre from "../../styles/metre-brand.css?inline";

it.each([
  ["light", "metre", true, true, "rgb(250, 250, 250)", "hidden"],
  ["dark", "metre", true, true, "rgb(19, 19, 21)", "hidden"],
  ["light", "chat", true, false, "rgb(255, 248, 243)", "visible"],
  ["light", "metre", false, false, "rgb(255, 248, 243)", "visible"],
] as const)(
  "cold parser first frame %s / %s, Product=%s",
  async (theme, saved, product, expectedMarker, background, visibility) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:820px;height:440px;border:0";
    // The exact HTML parser runs in a distinct document; seed only synthetic
    // localStorage and withhold the deferred module to inspect its first paint.
    const initial = `<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:">
      <script>
      Object.defineProperty(window, "localStorage",{value:{getItem(key){
        if (key === "laolao:active-mode") return ${JSON.stringify(saved)};
        if (key.startsWith("openclaw.control.settings.v1:")) return JSON.stringify({theme:"claw",themeMode:${JSON.stringify(theme)}});
        return null;
      }}});
      Object.defineProperty(window,"sessionStorage",{value:{getItem(){return null;}}});
      Object.defineProperty(window,"matchMedia",{value:()=>({matches:${theme === "light"}})});
      </script>`;
    const snapshot = `<script>
      requestAnimationFrame(()=>{
        const root=document.documentElement, splash=document.getElementById("laolao-splash"), c=splash.querySelector(".laolao-splash__content");
        const cs=getComputedStyle(splash);
        root.dataset.firstPaint=JSON.stringify({marker:root.hasAttribute("data-laolao-splash-metre"),background:cs.backgroundColor,image:cs.backgroundImage,content:getComputedStyle(c).visibility,mode:root.getAttribute("data-laolao-mode")});
      });
      </script>`;
    frame.srcdoc = (
      product
        ? source.replace('<html lang="en"', '<html lang="zh-CN" data-pinkie-native-glass="1"')
        : source
    )
      .replace("<head>", "<head>" + initial)
      .replace("</head>", "<style>" + splash + "\n" + metre + "</style></head>")
      .replace('<script type="module" src="/src/main.ts"></script>', snapshot);
    document.body.append(frame);
    try {
      await expect
        .poll(() => frame.contentDocument?.documentElement.dataset.firstPaint)
        .toBeTruthy();
      const first = JSON.parse(frame.contentDocument!.documentElement.dataset.firstPaint!);
      expect(first).toMatchObject({
        marker: expectedMarker,
        background,
        content: visibility,
        mode: null,
      });
      if (expectedMarker) {
        expect(first.image).toBe("none");
      } else {
        expect(first.image).not.toBe("none");
      }
    } finally {
      frame.remove();
    }
  },
);
