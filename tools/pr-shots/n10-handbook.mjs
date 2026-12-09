// Run with: node --import tsx tools/pr-shots/n10-handbook.mjs --out shots
// N10 handbook: month / clippings / entry views mounted by the native study-desk host
// (ui/src/lib/study-desk/study-desk.ts + study-desk/handbook.ts). Pinkie mode, 1440 / 820,
// day / night. The installed Pinkie bundle still ships the legacy injections, so before
// navigation these are answered 200 with an empty body (they are what this PR retires):
//   laolao-study-desk.js/.css, laolao-study-desk-split*.js/.css, laolao-study-desk-handbook.js/.css
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const PINKIE = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
// HB_VIEW=month|clippings picks which view the captured frame ends on (default clippings);
// the name suffix keeps the two sets of shots apart.
const VIEW = process.env.HB_VIEW === "month" ? "month" : "clippings";
const SESSION_KEY = "agent:learning:main";

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.learning.desk.today": {
      date: "2026-12-08",
      focus: { title: "今日练习" },
      almanac: { protagonist: { tape: "mint" } },
      streak: { current: 3 },
    },
    "pinkie.learning.desk.month": {
      month: "2026-12",
      today: "2026-12-08",
      prev: "2026-11",
      next: "2027-01",
      studiedDays: 0,
      days: [],
    },
    "pinkie.learning.desk.clippings.saved": {
      clips: [
        {
          url: "https://example.com/a",
          title: "一篇收藏的报道",
          source: "示例",
          at: 1765000000000,
        },
      ],
    },
    "pinkie.learning.ref.resolve": {
      cards: [{ ok: true, kind: "point", title: "示例词条", detail: "详情", status: "已收" }],
    },
  },
};

async function stubLegacyInjection({ page }) {
  if (!PINKIE) {
    return;
  }
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  // study-desk-boot.ts stays inert while a legacy <script src*="/laolao-study-desk.js"> tag
  // is in the document (blanking the file does not remove the tag), so #pinkie-study-desk
  // never mounts; strip the legacy study-desk tags from the HTML.
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|woff2?)$/.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const html = (await response.text()).replace(
        /<script\b[^>]*\bsrc=["'][^"']*\/laolao-study-desk[^"']*["'][^>]*>\s*<\/script>/gi,
        "",
      );
      await route.fulfill({ response, body: html });
    },
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

async function exerciseHandbook({ page }) {
  if (!PINKIE) {
    return;
  }
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });
  // The desk opens on its chat view; the handbook links (.pk-month-link) are added by
  // mountToday, so open 今日 from the rail first, as a user would.
  await desk.locator('.rail-nav [data-go="today"]').click();
  await page.waitForFunction(
    () => document.querySelector("#pinkie-study-desk")?.dataset.view === "today",
  );
  await desk.locator(".home h2.greet").waitFor({ timeout: 30_000 });
  // Production wiring: the kit must reach the handbook, never the "connecting" hint.
  // 本月 → / 剪报本 are added to the today page's .desk-date-row by handbook.mountToday;
  // fail with the reason instead of a bare timeout when the today view does not call it.
  const link = desk.locator(".pk-month-link");
  assert.equal(
    await link.count(),
    1,
    "today view has no handbook entry (.desk-date-row / handbook.mountToday not wired): " +
      "month / clippings are unreachable from the product UI",
  );
  await link.click();
  await desk.locator("[data-view=month], .pk-month").first().waitFor({ timeout: 30_000 });
  assert.equal(await desk.getByText("手账正在连接").count(), 0, "deskKit must be wired in boot");
  if (VIEW === "month") {
    return;
  }
  await desk.getByRole("button", { name: "回今日" }).first().click();
  const clippings = desk.getByRole("button", { name: "剪报本" }).first();
  await clippings.scrollIntoViewIfNeeded();
  // .desk-page-tools floats over the page's top-right corner (z-index 7); at 820 px it sat on
  // 剪报本 and took the click. Check the layout itself instead of forcing the click.
  const hit = await clippings.evaluate((btn) => {
    const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const b = btn.getBoundingClientRect();
    const tools = [
      ...(btn.closest("#pinkie-study-desk")?.querySelectorAll(".desk-page-tools") ?? []),
    ]
      .map((t) => t.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return {
      button: box(b),
      overlapping: tools
        .filter((r) => r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom)
        .map(box),
      onTop: top !== null && btn.contains(top),
      topElement: top?.outerHTML.slice(0, 160) ?? null,
    };
  });
  assert.deepEqual(hit.overlapping, [], `剪报本 overlaps .desk-page-tools: ${JSON.stringify(hit)}`);
  assert.ok(hit.onTop, `剪报本 is covered at its center: ${JSON.stringify(hit)}`);
  await clippings.click();
  await desk.getByText("一篇收藏的报道").waitFor({ timeout: 30_000 });
  // .pk-clip is styled by study-desk-views.css; check the computed style so a missing
  // import in styles.css fails here instead of shipping clippings as bare text.
  const clip = await desk
    .locator(".pk-clip")
    .first()
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        position: cs.position,
        paddingLeft: Number.parseFloat(cs.paddingLeft),
        radius: cs.borderTopLeftRadius,
        boxShadow: cs.boxShadow,
        clipPath: cs.clipPath,
      };
    });
  const unstyled = `.pk-clip unstyled (study-desk-views.css not applied): ${JSON.stringify(clip)}`;
  assert.equal(clip.position, "relative", unstyled);
  assert.equal(clip.radius, "2px", unstyled);
  assert.ok(clip.paddingLeft >= 12, unstyled);
  assert.notEqual(clip.boxShadow, "none", unstyled);
  assert.match(clip.clipPath, /^polygon\(/, unstyled);
  assert.equal(await desk.getByText("手账正在连接").count(), 0);
  // entry has no product entry point yet (nothing calls go("entry", { ref })): not faked here.
  assert.equal(await desk.getByText("词条", { exact: true }).count(), 0, "entry title is 手账条目");
}

await captureShots({
  name: `n10-handbook-${VIEW}`,
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: exerciseHandbook,
  // Learning mode hides #laolao-session-manager; the native desk root is the landmark.
  ready: "#pinkie-study-desk",
});
