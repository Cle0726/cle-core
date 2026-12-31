// Ported from super-pinkie/ui/injections/laolao-workspace-focus.js.
// K6: workspace rail focus — classification/grouping helpers plus an
// explicit DI presentation controller. No module-load side effects, no
// global state, no DOM observation inside these helpers.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { html, render } from "lit";
import { describe, expect, it } from "vitest";
import {
  classifyPath,
  createWorkspaceFocusPresenter,
  rowPath,
  sectionKind,
  SECTION_LABELS,
} from "./workspace-focus.ts";

describe("classifyPath", () => {
  it("classifies known system folders and files as internal", () => {
    expect(classifyPath(".git/hooks/pre-commit")).toBe("internal");
    expect(classifyPath("project/.openclaw/state.json")).toBe("internal");
    expect(classifyPath("memory/notes.md")).toBe("internal");
    expect(classifyPath("skills/foo/bar.ts")).toBe("internal");
    expect(classifyPath("node_modules/left-pad/index.js")).toBe("internal");
    expect(classifyPath("__pycache__/a.pyc")).toBe("internal");
    expect(classifyPath("agents.md")).toBe("internal");
    expect(classifyPath("soul.md")).toBe("internal");
    expect(classifyPath(".gitignore")).toBe("internal");
    expect(classifyPath(".DS_Store")).toBe("internal");
    expect(classifyPath("openclaw-workspace-state-abc.json")).toBe("internal");
    expect(classifyPath("openclaw-workspace-state.json")).toBe("internal");
  });

  it("classifies known delivery folders and filenames as delivery", () => {
    expect(classifyPath("final/report.pdf")).toBe("delivery");
    expect(classifyPath("publish/site/index.html")).toBe("delivery");
    expect(classifyPath("deliverables/thing.zip")).toBe("delivery");
    expect(classifyPath("exports/data.csv")).toBe("delivery");
    expect(classifyPath("releases/v1.tar.gz")).toBe("delivery");
    expect(classifyPath("my-final-cut.mp4")).toBe("delivery");
    expect(classifyPath("master_mix.wav")).toBe("delivery");
    expect(classifyPath("deliver_2026.zip")).toBe("delivery");
  });

  it("classifies a bare run folder itself as delivery", () => {
    expect(classifyPath("project/runs")).toBe("delivery");
    expect(classifyPath("project/runs/anything")).toBe("delivery");
  });

  it("classifies known material folders and filenames as material", () => {
    expect(classifyPath("uploads/photo.png")).toBe("material");
    expect(classifyPath("attachments/doc.pdf")).toBe("material");
    expect(classifyPath("inbox/message.txt")).toBe("material");
    expect(classifyPath("inputs/data.json")).toBe("material");
    expect(classifyPath("references/spec.md")).toBe("material");
    expect(classifyPath("materials/texture.psd")).toBe("material");
    expect(classifyPath("user_upload.jpg")).toBe("material");
    expect(classifyPath("source-video.mov")).toBe("material");
  });

  it("classifies known process folders and filenames as internal", () => {
    expect(classifyPath("clawhub/x.json")).toBe("internal");
    expect(classifyPath("operations/run.sh")).toBe("internal");
    expect(classifyPath("reports/out.txt")).toBe("internal");
    expect(classifyPath("scripts/build.js")).toBe("internal");
    expect(classifyPath("logs/app.log")).toBe("internal");
    expect(classifyPath("tmp/scratch.txt")).toBe("internal");
    expect(classifyPath("cache/blob.bin")).toBe("internal");
    expect(classifyPath("task_queue.json")).toBe("internal");
    expect(classifyPath("watchdog_state.json")).toBe("internal");
    expect(classifyPath("debug_frame.png")).toBe("internal");
    expect(classifyPath("app.log")).toBe("internal");
  });

  it("classifies anything else as other", () => {
    expect(classifyPath("notes.md")).toBe("other");
    expect(classifyPath("project/README.md")).toBe("other");
    expect(classifyPath("random/path/file.txt")).toBe("other");
  });

  it("is case-insensitive and tolerates backslash paths", () => {
    expect(classifyPath("FINAL\\Report.PDF")).toBe("delivery");
    expect(classifyPath("UPLOADS\\photo.PNG")).toBe("material");
    expect(classifyPath(".GIT\\config")).toBe("internal");
  });

  it("material takes priority over delivery when both folder and filename cues are present", () => {
    // material is checked before delivery in classification order
    expect(classifyPath("uploads/final-draft.pdf")).toBe("material");
  });
});

describe("rowPath", () => {
  function buildRow(name: string, meta: string): HTMLElement {
    const row = document.createElement("div");
    const nameEl = document.createElement("span");
    nameEl.className = "chat-workspace-rail__file-name";
    nameEl.textContent = name;
    const metaEl = document.createElement("span");
    metaEl.className = "chat-workspace-rail__file-meta";
    metaEl.textContent = meta;
    row.append(nameEl, metaEl);
    return row;
  }

  it("strips a trailing size suffix from the meta path", () => {
    const row = buildRow("report.pdf", "final/report.pdf / 12.3 KB");
    expect(rowPath(row)).toBe("final/report.pdf");
  });

  it("falls back to the filename when it already looks like a path", () => {
    const row = buildRow("final/report.pdf", "12.3 KB");
    expect(rowPath(row)).toBe("final/report.pdf");
  });

  it.each([
    ["AGENTS.md", "122 B", "internal"],
    ["report.txt", "1.5 KB", "internal"],
    ["input.csv", "0 B", "material"],
    ["final.pdf", "2 MB", "delivery"],
  ])("classifies a top-level %s by its name when metadata is just %s", (name, size, kind) => {
    const path = rowPath(buildRow(name, size));
    expect(path).toBe(name);
    expect(classifyPath(path)).toBe(kind);
  });

  it("falls back to meta text verbatim when it has no size suffix", () => {
    const row = buildRow("report.pdf", "final/report.pdf");
    expect(rowPath(row)).toBe("final/report.pdf");
  });

  it("falls back to the plain filename when nothing else is available", () => {
    const row = buildRow("report.pdf", "");
    expect(rowPath(row)).toBe("report.pdf");
  });
});

describe("sectionKind", () => {
  it("recognizes original native headings", () => {
    expect(sectionKind("Changed")).toBe("changed");
    expect(sectionKind("Artifacts")).toBe("artifacts");
    expect(sectionKind("Read")).toBe("read");
    expect(sectionKind("Files")).toBe("browser");
  });

  it("recognizes already-localized display labels", () => {
    expect(sectionKind("本轮重点文件")).toBe("changed");
    expect(sectionKind("会话附件")).toBe("artifacts");
    expect(sectionKind("会话资料")).toBe("read");
    expect(sectionKind("工作目录")).toBe("browser");
  });

  it("returns null for unrecognized headings", () => {
    expect(sectionKind("Something Else")).toBeNull();
    expect(sectionKind("")).toBeNull();
  });
});

describe("SECTION_LABELS", () => {
  it("maps each section kind to its display label", () => {
    expect(SECTION_LABELS.get("changed")).toBe("本轮重点文件");
    expect(SECTION_LABELS.get("artifacts")).toBe("会话附件");
    expect(SECTION_LABELS.get("read")).toBe("会话资料");
    expect(SECTION_LABELS.get("browser")).toBe("工作目录");
  });
});

describe("workspace title redraw", () => {
  function paint(rail: HTMLElement, labels: string[]): HTMLElement[] {
    render(
      html`
        <div class="laolao-workspace-focus"></div>
        ${labels.map(
          (label) => html`
            <section class="chat-workspace-rail__section">
              <div class="chat-workspace-rail__section-title">${label}</div>
            </section>
          `,
        )}
      `,
      rail,
    );
    return Array.from(rail.querySelectorAll<HTMLElement>(".chat-workspace-rail__section-title"));
  }

  it("can render new locale text into the same four Lit titles after relabeling", () => {
    const rail = document.createElement("aside");
    const presenter = createWorkspaceFocusPresenter();
    const titles = paint(rail, ["已更改", "已读取", "工件", "项目文件"]);
    const contents = () => titles.map((title) => title.textContent);
    presenter.decorate(rail);
    expect(contents()).toEqual(["本轮重点文件", "会话资料", "会话附件", "工作目录"]);

    const next = ["تم التغيير", "تمت القراءة", "العناصر", "ملفات المشروع"];
    paint(rail, next);
    presenter.decorate(rail);
    expect(contents()).toEqual(next);
    expect(rail.querySelector("button")).toBeNull();
    presenter.dispose();
  });

  it("keeps the original text and comment nodes across repeated passes and independent rails", () => {
    const rail = document.createElement("aside");
    const peer = document.createElement("aside");
    const presenter = createWorkspaceFocusPresenter();
    const [title] = paint(rail, ["Changed"]);
    const [other] = paint(peer, ["Changed"]);
    const nodes = Array.from(title.childNodes);
    presenter.decorate(rail);
    presenter.decorate(rail);

    expect(title.textContent).toBe("本轮重点文件");
    expect(title.childNodes).toHaveLength(nodes.length);
    nodes.forEach((node, index) => expect(title.childNodes[index]).toBe(node));
    expect(other.textContent).toBe("Changed");
    presenter.dispose();
  });

  it("preserves blank and unknown titles and can repopulate an empty section", () => {
    const rail = document.createElement("aside");
    const presenter = createWorkspaceFocusPresenter();
    const [title, unknown] = paint(rail, ["", "その他"]);
    presenter.decorate(rail);
    expect(title.textContent).toBe("");
    expect(unknown.textContent).toBe("その他");

    paint(rail, ["Read", "その他"]);
    presenter.decorate(rail);
    expect(title.textContent).toBe("会话资料");
    paint(rail, ["", "その他"]);
    expect(title.textContent).toBe("");
    expect(unknown.textContent).toBe("その他");
    presenter.dispose();
  });
});

describe("createWorkspaceFocusPresenter", () => {
  function buildRail(): HTMLElement {
    const rail = document.createElement("aside");
    rail.className = "chat-workbench-rail-host";

    const header = document.createElement("div");
    header.className = "chat-workspace-rail__header";
    rail.append(header);

    const changed = document.createElement("section");
    changed.className = "chat-workspace-rail__section";
    const changedTitle = document.createElement("div");
    changedTitle.className = "chat-workspace-rail__section-title";
    changedTitle.textContent = "Changed";
    changed.append(changedTitle);

    const changedRow = document.createElement("div");
    changedRow.className = "chat-workspace-rail__file";
    const changedName = document.createElement("span");
    changedName.className = "chat-workspace-rail__file-name";
    changedName.textContent = "tmp/scratch.txt";
    changedRow.append(changedName);
    changed.append(changedRow);

    const deliveryRow = document.createElement("div");
    deliveryRow.className = "chat-workspace-rail__file";
    const deliveryName = document.createElement("span");
    deliveryName.className = "chat-workspace-rail__file-name";
    deliveryName.textContent = "final/report.pdf";
    deliveryRow.append(deliveryName);
    changed.append(deliveryRow);

    rail.append(changed);

    const browser = document.createElement("div");
    browser.className = "chat-workspace-rail__browser";
    const browserRow = document.createElement("div");
    browserRow.className = "chat-workspace-rail__file";
    const browserName = document.createElement("span");
    browserName.className = "chat-workspace-rail__file-name";
    browserName.textContent = "node_modules/left-pad/index.js";
    browserRow.append(browserName);
    browser.append(browserRow);
    rail.append(browser);

    return rail;
  }

  it("decorates sections, relabels headings, and hides internal rows by default", () => {
    const rail = buildRail();
    const presenter = createWorkspaceFocusPresenter();
    presenter.decorate(rail);

    const section = rail.querySelector(".chat-workspace-rail__section") as HTMLElement;
    expect(section.dataset.laolaoWorkspaceSection).toBe("changed");
    const title = section.querySelector(".chat-workspace-rail__section-title");
    expect(title?.textContent).toBe("本轮重点文件");

    const rows = section.querySelectorAll(".chat-workspace-rail__file");
    expect(rows[0]?.getAttribute("data-laolao-focus-kind")).toBe("internal");
    expect(rows[0]?.getAttribute("data-laolao-focus-hidden")).toBe("true");
    expect(rows[1]?.getAttribute("data-laolao-focus-kind")).toBe("delivery");
    expect(rows[1]?.getAttribute("data-laolao-focus-hidden")).toBe("false");

    const browser = rail.querySelector(".chat-workspace-rail__browser") as HTMLElement;
    expect(browser.dataset.laolaoWorkspaceSection).toBe("browser");
    const browserRow = browser.querySelector(".chat-workspace-rail__file");
    expect(browserRow?.getAttribute("data-laolao-focus-hidden")).toBe("true");

    presenter.dispose();
  });

  it("adds a focus control summarizing how many rows are hidden", () => {
    const rail = buildRail();
    const presenter = createWorkspaceFocusPresenter();
    presenter.decorate(rail);

    const control = rail.querySelector(".laolao-workspace-focus") as HTMLElement;
    expect(control).not.toBeNull();
    expect(control.hidden).toBe(false);
    const toggle = control.querySelector(".laolao-workspace-focus__toggle");
    expect(toggle?.textContent).toContain("显示过程 / 系统文件");

    presenter.dispose();
  });

  it("reveals internal/other rows once the toggle is requested", () => {
    const rail = buildRail();
    const presenter = createWorkspaceFocusPresenter();
    presenter.decorate(rail);

    const toggle = rail.querySelector(".laolao-workspace-focus__toggle") as HTMLButtonElement;
    toggle.click();

    const section = rail.querySelector(".chat-workspace-rail__section") as HTMLElement;
    const rows = section.querySelectorAll(".chat-workspace-rail__file");
    expect(rows[0]?.getAttribute("data-laolao-focus-hidden")).toBe("false");
    expect(toggle.textContent).toBe("收起过程文件");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    presenter.dispose();
  });

  it("hides the focus control entirely when nothing is hidden", () => {
    const rail = document.createElement("aside");
    const section = document.createElement("section");
    section.className = "chat-workspace-rail__section";
    const title = document.createElement("div");
    title.className = "chat-workspace-rail__section-title";
    title.textContent = "Changed";
    section.append(title);
    const row = document.createElement("div");
    row.className = "chat-workspace-rail__file";
    const name = document.createElement("span");
    name.className = "chat-workspace-rail__file-name";
    name.textContent = "final/report.pdf";
    row.append(name);
    section.append(row);
    rail.append(section);

    const presenter = createWorkspaceFocusPresenter();
    presenter.decorate(rail);

    const control = rail.querySelector(".laolao-workspace-focus") as HTMLElement;
    expect(control.hidden).toBe(true);

    presenter.dispose();
  });

  it.each(["toggle", "outside"] as const)(
    "removes the zero-count control from layout and keeps %s focus usable across updates",
    (owner) => {
      const presenter = createWorkspaceFocusPresenter();
      const rail = buildRail();
      rail.classList.add("chat-workspace-rail");
      const style = document.createElement("style");
      style.textContent = readFileSync(
        path.resolve(
          path.dirname(fileURLToPath(import.meta.url)),
          "../../styles/workspace-focus.css",
        ),
        "utf8",
      );
      const outside = document.createElement("button");
      const collapse = document.createElement("button");
      collapse.className = "chat-workspace-rail__collapse-toggle";
      rail.querySelector(".chat-workspace-rail__header")!.append(collapse);
      document.body.append(style, outside, rail);
      try {
        presenter.decorate(rail);
        const control = rail.querySelector<HTMLElement>(".laolao-workspace-focus")!;
        const toggle = control.querySelector("button")!;
        const extraRows = [
          ...rail.querySelectorAll<HTMLElement>('[data-laolao-focus-hidden="true"]'),
        ];
        expect(extraRows.length).toBeGreaterThan(0);
        const section = extraRows[0]!.parentElement!;
        (owner === "toggle" ? toggle : outside).focus();
        for (const row of extraRows) {
          row.remove();
        }
        presenter.decorate(rail);
        expect(control.hidden).toBe(true);
        expect(getComputedStyle(control).display).toBe("none");
        expect(document.activeElement).toBe(owner === "toggle" ? collapse : outside);
        section.append(extraRows[0]!);
        presenter.decorate(rail);
        expect(control.hidden).toBe(false);
        expect(getComputedStyle(control).display).toBe("flex");
        expect(toggle.textContent).toContain("（1）");
        expect(document.activeElement).toBe(owner === "toggle" ? collapse : outside);
      } finally {
        presenter.dispose();
        style.remove();
        outside.remove();
        rail.remove();
      }
    },
  );

  it("treats a missing-badge row as internal regardless of its path", () => {
    const rail = buildRail();
    const section = rail.querySelector(".chat-workspace-rail__section") as HTMLElement;
    const deliveryRow = section.querySelectorAll(".chat-workspace-rail__file")[1] as HTMLElement;
    const badge = document.createElement("span");
    badge.className = "chat-workspace-rail__file-badge";
    badge.textContent = "missing";
    deliveryRow.append(badge);

    const presenter = createWorkspaceFocusPresenter();
    presenter.decorate(rail);

    expect(deliveryRow.getAttribute("data-laolao-focus-kind")).toBe("internal");
    expect(deliveryRow.getAttribute("data-laolao-focus-hidden")).toBe("true");

    presenter.dispose();
  });

  it("dispose() removes listeners so a later toggle click has no effect", () => {
    const rail = buildRail();
    const presenter = createWorkspaceFocusPresenter();
    presenter.decorate(rail);

    const toggle = rail.querySelector(".laolao-workspace-focus__toggle") as HTMLButtonElement;
    presenter.dispose();
    toggle.click();

    // No re-decoration should have been applied by the disposed presenter.
    expect(rail.dataset.laolaoSystemRequested).toBe("false");
  });

  it("does nothing when decorate() is called on a disconnected rail", () => {
    const rail = buildRail();
    const presenter = createWorkspaceFocusPresenter();
    expect(() => presenter.decorate(rail)).not.toThrow();
    presenter.dispose();
  });
});

describe("workspace-focus.css", () => {
  it("has zero !important declarations and zero light-dark( usages", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const cssPath = path.resolve(here, "../../styles/workspace-focus.css");
    const css = readFileSync(cssPath, "utf8");

    expect(css.length).toBeGreaterThan(200);
    expect(css.toLowerCase()).not.toContain("!important");
    expect(css).not.toContain("light-dark(");
    expect(css).toContain("laolao-workspace-focus");
    expect(css).toContain('[data-laolao-workspace-section="changed"]');
  });
});
