import type { LessonController } from "../study-desk-views/lesson.ts";
import type { StudyDeskKitApi, StudyDeskRequestFn } from "./types.ts";
type Exam = { name: string; id: string; date?: string; daysLeft?: number; note?: string };
type Point = {
  i?: number;
  text: string;
  state?: "none" | "learned" | "weak" | "lit" | "mastered";
  evidence?: { lessons?: number; attempts?: number };
};
type Subject = { name: string; chapters: { k: string; t: string; items: Point[] }[] };
export type TodayProgress = {
  exams?: Exam[];
  streak?: { current?: number };
  goals?: { minutes?: number; lessons?: number };
  progress?: { lessons?: number };
  subjectWarnings?: { name: string; daysIdle?: number }[];
  mastery?: { total?: number; lit?: number; subjects?: Subject[] };
};
export function mountTodayProgress(
  host: HTMLElement,
  right: HTMLElement,
  data: TodayProgress,
  deps: {
    kit?: StudyDeskKitApi | null;
    lesson?: LessonController;
    request: StudyDeskRequestFn;
    refresh: () => void;
    startSet: (params: Record<string, unknown>) => void;
    icon: (name: string, opts: { size: string }) => HTMLElement;
    el: <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      className?: string,
      text?: string,
    ) => HTMLElementTagNameMap[K];
    button: (text: string, action: () => void, className?: string) => HTMLButtonElement;
  },
) {
  const doc = host.ownerDocument;
  const { kit, lesson, request, refresh, startSet, icon, el, button } = deps;
  function examForm(exam: Exam, host: HTMLElement) {
    host.querySelector("dialog.desk-exam")?.remove();
    const dialog = el("dialog", "desk-exam"),
      form = el("form");
    form.method = "dialog";
    const label = el("label", "", exam.name + "考试日期"),
      input = el("input");
    input.type = "date";
    input.required = true;
    input.value = exam.date || "";
    label.append(input);
    const error = el("p", "err");
    error.setAttribute("role", "status");
    const save = button("保存日期", () => {}, "confirm");
    save.type = "submit";
    form.append(
      el("h3", "", "设置考试日期"),
      label,
      error,
      save,
      button("取消", () => dialog.close(), "link"),
    );
    dialog.append(form);
    host.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!input.value || save.disabled) return;
      save.disabled = true;
      try {
        const exams = (data.exams || []).map((item) => ({
          id: item.id,
          name: item.name,
          date: item.id === exam.id ? input.value : item.date,
        }));
        await request("pinkie.learning.pact.set", { patch: { exams } });
        dialog.close();
        if (host.isConnected) refresh();
      } catch (err) {
        error.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        save.disabled = false;
      }
    });
    dialog.showModal();
    input.focus();
  }
  const countdown = el("div", "countdown");
  [...(data.exams || [])]
    .sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity))
    .forEach((exam, i) => {
      const card = el("div", "cd" + (i ? " far" : "")),
        name = el("small", "", exam.name + (exam.date ? " 还剩" : ""));
      if (!i && exam.date) name.prepend(el("i"));
      card.append(name);
      if (exam.date && Number.isFinite(exam.daysLeft)) {
        const number = el("b"),
          count = el("strong", "", "0");
        number.append(count, el("span", "", "天"));
        card.append(number, el("em", "", exam.note || ""));
        count.textContent = String(exam.daysLeft);
      } else {
        const number = el("b", "cd-none");
        number.append(el("strong", "", "未定"));
        const set = button("设置考试日期", () => examForm(exam, host), "exam-set");
        set.prepend(icon("calendar", { size: "xs" }));
        card.append(number, set);
      }
      countdown.append(card);
    });
  // 连续天数用一排七颗星（星星是唯一的进度单位）；目标和上课数是铅笔小字。
  const streakDays = data.streak?.current || 0,
    streak = el("div", "pk-streak", `连续 ${streakDays} 天`);
  if (kit)
    streak.append(
      kit.stars(
        Array.from({ length: 7 }, (_, i) =>
          i < streakDays % 7 || (streakDays && streakDays % 7 === 0) ? "full" : "",
        ),
        { label: `连续 ${streakDays} 天` },
      ),
    );
  right.append(
    countdown,
    streak,
    el(
      "div",
      "cd-sub",
      `每天 ${data.goals?.minutes ?? 30} 分钟 · 上课 ${data.progress?.lessons || 0} / ${data.goals?.lessons ?? 2} 节`,
    ),
  );
  const warning = data.subjectWarnings?.[0];
  if (warning)
    right.append(
      el(
        "p",
        "subject-warning",
        `${warning.name}已有 ${warning.daysIdle ?? "几"} 天没碰，可以留一小组给它。`,
      ),
    );
  const map = el("div", "map in"),
    heading = el("div", "map-h"),
    count = el("b", "", String(data.mastery?.lit || 0));
  heading.append(count, doc.createTextNode(` / ${data.mastery?.total || 144} 个考点已点亮`));
  map.append(heading);
  const rows = el("div", "map-rows"),
    cap = el("div", "map-cap", "悬停看考点，点一下，先学再练。");
  let index = 0;
  for (const subject of data.mastery?.subjects || []) {
    const row = el("div", "mrow"),
      dots = el("div", "dots");
    const label = el("span", "mrow-name");
    label.title = subject.name;
    label.append(
      el("span", "full", subject.name),
      el(
        "span",
        "short",
        ({ 计算机网络: "计网", 电工电子: "电工" } as Record<string, string>)[subject.name] ||
          subject.name,
      ),
    );
    row.append(label, dots);
    for (const [ci, chapter] of subject.chapters.entries())
      for (const [ii, item] of chapter.items.entries()) {
        const dot = button(
          "",
          () => {
            if (lesson) void lesson.open({ k: chapter.k, i: item.i ?? ii });
            else startSet({ chapter: chapter.k, item: item.i, size: 3 });
          },
          "dot" +
            (item.state === "mastered"
              ? " m"
              : item.state === "lit"
                ? " l"
                : item.state === "weak"
                  ? " weak"
                  : item.state === "learned"
                    ? " learned"
                    : "") +
            (!ii && ci ? " gap" : ""),
        );
        if (kit) dot.append(kit.star(item.state || "none"));
        dot.dataset.ch = chapter.k;
        dot.style.setProperty("--d", String(index++));
        dot.setAttribute("aria-label", `${subject.name} · ${chapter.t} · ${item.text}`);
        const description = `${subject.name} · ${chapter.t}：${item.text} · ${{ none: "没学", learned: "学过", lit: "做对过", mastered: "独立掌握", weak: "待复测" }[item.state ?? "none"] || "没学"} · 上过 ${item.evidence?.lessons || 0} 节课 · 答过 ${item.evidence?.attempts || 0} 题`;
        dot.setAttribute("aria-label", description);
        const focus = () => {
          cap.textContent = description;
          rows
            .querySelectorAll<HTMLElement>(".dot")
            .forEach((n) => n.classList.toggle("dim", n.dataset.ch !== chapter.k));
        };
        const blur = () =>
          rows.querySelectorAll<HTMLElement>(".dot").forEach((n) => n.classList.remove("dim"));
        dot.addEventListener("pointerenter", focus);
        dot.addEventListener("focus", focus);
        dot.addEventListener("pointerleave", blur);
        dot.addEventListener("blur", blur);
        dots.append(dot);
      }
    rows.append(row);
  }
  const legend = el("div", "map-legend");
  for (const [st, label] of [
    ["none", "没学"],
    ["learned", "学过"],
    ["weak", "待复测"],
    ["lit", "做对过"],
    ["mastered", "独立掌握"],
  ]) {
    const entry = el("span");
    entry.dataset.state = st;
    entry.append(kit ? kit.star(st) : el("i", "map-key"), doc.createTextNode(label));
    legend.append(entry);
  }
  map.append(rows, legend, cap);
  right.append(map);
}
