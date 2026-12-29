// Optional fixture pass for chat-open-tabs. Use the product checkout's real
// store and parser, with a temporary index containing only generated files.
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function filePreviews(page, sessionKey, out) {
  const product = path.resolve(process.env.TAB_PRODUCT);
  const root = path.resolve(process.env.TAB_SAMPLES);
  const { ArtifactStore } = await import(
    pathToFileURL(path.join(product, "services/mode-architecture/artifacts.mjs")).href
  );
  const temp = await mkdtemp(path.join(os.tmpdir(), "tab-samples-"));
  const store = new ArtifactStore(temp);
  const seen = [];
  try {
    await page.route(/\/laolao-vendor-(?:pdf|mermaid)/, (route) => {
      const name = new URL(route.request().url()).pathname.slice(1);
      if (!/^laolao-vendor-[\w./-]+$/.test(name) || name.includes("..")) {
        return route.abort();
      }
      return route.fulfill({
        path: path.join(product, "ui/injections", name),
        ...(name.endsWith("js") ? { contentType: "text/javascript" } : {}),
      });
    });
    await page.route("https://example.invalid/**", (route) => {
      seen.push("remote image");
      return route.abort();
    });
    await page.exposeFunction("readSample", async (method, params) => {
      const { id, v, offset } = params;
      if (method === "pinkie.artifacts.get") {
        return store.get(id);
      }
      if (method === "pinkie.artifacts.read") {
        return store.read(id, v, offset);
      }
      if (method === "pinkie.artifacts.inspect") {
        return store.inspect(params);
      }
      throw new Error("unexpected fixture request");
    });
    await page.evaluate(() => {
      // oxlint-disable-next-line no-underscore-dangle -- 产品注入暴露的名字
      const sidebar = window.__laolaoSidebar;
      const request = sidebar.gwRequest.bind(sidebar);
      sidebar.gwRequest = (method, params, ...rest) =>
        /^pinkie\.artifacts\.(get|inspect|read)$/.test(method)
          ? window.readSample(method, params)
          : request(method, params, ...rest);
    });
    const result = {};
    const host = page.locator(".pinkie-art-inline .pinkie-art-view__body");
    const files = (await readdir(root))
      .filter((name) => /^(garden|broken)\./.test(name))
      .filter((name) => !process.env.TAB_FILTER || new RegExp(process.env.TAB_FILTER).test(name));
    for (const name of files) {
      const work = store.record({ file: path.join(root, name), sessionKey, source: "delivery" });
      if (!work) {
        throw new Error("not indexed " + name);
      }
      await page.evaluate((id) => window.PinkieArtifacts.openViewer(id), work.id);
      await host.waitFor();
      await page
        .locator(".pinkie-art-inline .pinkie-art-view__body[aria-busy]")
        .waitFor({ state: "detached" });
      await page.waitForTimeout(
        /\.(mmd|mindmap|pdf|ai|mp4|webm|avi|mkv|mov|heic)$/.test(name) ? 700 : 120,
      );
      const view = await host.evaluate((el) => {
        const q = (s) => el.querySelector(s);
        return (
          q(".pinkie-art-fallback")?.querySelector("p")?.textContent ||
          (q("iframe")
            ? "frame"
            : q("canvas")
              ? "canvas"
              : q("img")?.naturalWidth
                ? "image"
                : q("video,audio")?.readyState
                  ? "media"
                  : q(".pinkie-tab-choice")
                    ? "archive"
                    : q("pre .hljs-keyword")
                      ? "highlight"
                      : el.textContent.trim()
                        ? "text"
                        : "EMPTY")
        );
      });
      if (name.startsWith("broken.") && !(await host.locator(".pinkie-art-fallback").count())) {
        throw new Error("missing fallback for " + name);
      }
      if (view === "frame" && /\.(mmd|mindmap)$/.test(name)) {
        await host.frameLocator("iframe").locator("#diagram svg").first().waitFor();
      }
      if (view === "media") {
        const player = host.locator("audio,video").first();
        await host.getByLabel("播放速度").selectOption("1.5");
        await player.evaluate((el) => {
          el.currentTime = 0.5;
        });
        if (!(await player.evaluate((el) => el.playbackRate === 1.5 && el.currentTime > 0))) {
          throw new Error("media controls " + name);
        }
        if (await host.locator("video").count()) {
          await host.locator('input[type="file"]').setInputFiles(path.join(root, "garden.srt"));
          await host.locator("video track").waitFor({ state: "attached" });
        }
      }
      result[name] = view;
      console.log(name, view);
      const shot = () =>
        page
          .locator(".pinkie-tab-panel")
          .screenshot({ path: path.join(out, "sample-" + name + ".png"), animations: "disabled" });
      await shot();
      if (view === "archive") {
        await host.locator(".pinkie-tab-choice").first().click();
        await host.locator("pre").waitFor();
        await page
          .locator(".pinkie-tab-panel")
          .screenshot({ path: path.join(out, "entry-" + name + ".png") });
      }
      await page.locator(".pinkie-tab-close").last().click();
    }
    await writeFile(path.join(out, "samples.json"), JSON.stringify(result, null, 2));
    if (seen.length || Object.values(result).includes("EMPTY")) {
      throw new Error("blank or unsafe preview");
    }
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}
