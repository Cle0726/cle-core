import { afterEach, describe, expect, it } from "vitest";
import { artifactFrameBridge } from "./artifact-frame-bridge.ts";

type Nav = { back: boolean; forward: boolean };

afterEach(() => {
  document.body.replaceChildren();
});

/** Mounts a work exactly as the viewer does and collects what the frame reports. */
function mount(body: string, clickId: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  const reports: Nav[] = [];
  let loads = 0;
  const listen = (event: MessageEvent) => {
    if (event.source === frame.contentWindow && event.data?.pinkieNav) {
      reports.push(event.data.pinkieNav as Nav);
    }
  };
  window.addEventListener("message", listen);
  frame.addEventListener("load", () => {
    loads += 1;
  });
  frame.srcdoc =
    body +
    `<script>addEventListener('load',function(){setTimeout(function(){document.getElementById('${clickId}').click()},30)})</script>` +
    artifactFrameBridge(0);
  document.body.append(frame);
  return {
    reports,
    loads: () => loads,
    stop: () => window.removeEventListener("message", listen),
  };
}

const settle = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 600);
  });

describe("artifactFrameBridge", () => {
  it("keeps an in-page link inside the work and reports it as history", async () => {
    const work = mount('<a id="go" href="#part">go</a><h2 id="part">part</h2>', "go");
    await settle();
    expect(work.loads()).toBe(1);
    expect(work.reports.at(-1)).toEqual({ back: true, forward: false });
    work.stop();
  });

  it("does not load the Control UI for a relative link", async () => {
    const work = mount('<a id="go" href="about.html">about</a>', "go");
    await settle();
    expect(work.loads()).toBe(1);
    expect(work.reports).toEqual([{ back: false, forward: false }]);
    work.stop();
  });

  it("leaves a link the work already handles alone", async () => {
    const work = mount(
      "<a id=\"go\" href=\"#part\">go</a><script>document.getElementById('go').addEventListener('click',function(e){e.preventDefault()})</script>",
      "go",
    );
    await settle();
    expect(work.reports).toEqual([{ back: false, forward: false }]);
    work.stop();
  });
});
