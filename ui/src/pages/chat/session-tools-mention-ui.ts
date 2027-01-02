/**
 * C2 @ mentions (laolao-session-tools.js "C2 @ mentions"): typing `@` in the
 * composer opens a picker of project files (when the session is bound to a
 * project) and other sessions; a pick inserts `@path` / `@「标题」` and a tag
 * strip under the input. On send the mentions are expanded (session digest,
 * file contents as text attachments) and long pastes folded in, then the
 * message goes through the pane's own `handleSendChat`.
 *
 * Query parsing and ranking reuse the #101 helpers in
 * `session-tools-mention.ts` unchanged.
 */
import {
  jsonSafe,
  parseMentionBlock,
  fileMentionNote,
  sessionMentionBlock,
  sessionMentionLabel,
} from "../../../../src/shared/chat-mention-refs.js";
import {
  clip,
  isTemp,
  utf8Base64,
  type ChatAttachment,
  type ChatPaneElement,
  type ChatPaneState,
  type SessionToolsKit,
} from "./session-tools-kit.ts";
import { foldPastes, pasteItems } from "./session-tools-long-paste.ts";
import { mentionFuzzyScore, parseMentionQuery } from "./session-tools-mention.ts";

const COMPOSER_TEXTAREA = ".agent-chat__composer-combobox textarea";
const CHAT_ONLY_KEY = "__laolaoChatOnly";

export type MentionItem =
  | { kind: "file"; path: string }
  /** `block`: the reference already sent once; re-used as is instead of digesting again. */
  | { kind: "session"; key: string; title: string; block?: string };

type SessionRow = { key: string; title: string };
type Candidates = {
  bound: boolean;
  files: Array<{ path: string; score: number }>;
  sessions: SessionRow[];
};
type MentionUi = {
  panel: HTMLElement;
  input: HTMLTextAreaElement;
  items: HTMLElement[];
  active: number;
  value: string;
  caret: number;
  start: number;
  key: string;
  route: string;
  agent: string;
};

export { jsonSafe };

export interface Mentions {
  mentionMap(key?: string): Map<string, MentionItem>;
  mentionCandidates(query: string, context?: { key: string; agent: string }): Promise<Candidates>;
  showMentions(input: HTMLTextAreaElement): Promise<void>;
  closeMentions(): void;
  pick(index: number): void;
  paintMentionTags(input: HTMLTextAreaElement): void;
  /** A sent message returns to the composer: remember what its mentions pointed at. */
  keepMentions(key: string, blocks: readonly string[]): void;
  expandMentions(
    text: string,
    key: string,
  ): Promise<{ text: string; attachments: ChatAttachment[] }>;
  sendWithMentions(input: HTMLTextAreaElement): Promise<boolean>;
  hasMentions(input: HTMLTextAreaElement): boolean;
  isOpen(): boolean;
  isSending(): boolean;
  bind(): () => void;
}

export function createMentions(
  kit: SessionToolsKit,
  isDispatchSavePending: (key: string) => boolean,
): Mentions {
  const { doc, win } = kit;
  const mentions = new Map<string, Map<string, MentionItem>>();
  const mentionMap = (key = kit.currentKey()) => {
    let map = mentions.get(key);
    if (!map) {
      map = new Map();
      mentions.set(key, map);
    }
    return map;
  };
  const stateOf = (node: Element): ChatPaneState | undefined =>
    node.closest<ChatPaneElement>("openclaw-chat-pane")?.state ?? kit.pane()?.state;

  const mentionKey = (input: HTMLTextAreaElement) => stateOf(input)?.sessionKey || kit.currentKey();
  let mentionUi: MentionUi | null = null;
  const closeMentions = () => {
    mentionUi?.panel.remove();
    mentionUi = null;
  };
  const queryOf = (input: HTMLTextAreaElement) =>
    input.selectionStart === input.selectionEnd
      ? parseMentionQuery(input.value, input.selectionStart ?? input.value.length)
      : null;
  const stillCurrent = (ui: MentionUi) =>
    ui.input.isConnected &&
    doc.activeElement === ui.input &&
    ui.input.value === ui.value &&
    ui.input.selectionStart === ui.caret &&
    ui.input.selectionEnd === ui.caret &&
    mentionKey(ui.input) === ui.key &&
    kit.currentKey() === ui.route &&
    kit.currentAgent() === ui.agent;

  const fileCache = new Map<string, { at: number; value: { bound: boolean; files: string[] } }>();
  const projectFiles = async (key: string) => {
    const cached = fileCache.get(key);
    if (cached && Date.now() - cached.at < 20_000) {
      return cached.value;
    }
    let value: { bound: boolean; files: string[] } = { bound: false, files: [] };
    try {
      const status = (await kit.request("pinkie.fs.status", { sessionKey: key }, 8000)) as {
        bound?: boolean;
        scope?: { bound?: boolean };
      };
      if (status?.bound || status?.scope?.bound) {
        const found = (await kit.request("pinkie.fs.find", { sessionKey: key }, 15_000)) as {
          files?: string[];
        };
        value = { bound: true, files: (found?.files || []).slice(0, 5000) };
      }
    } catch {
      // Not bound or the gateway is away: sessions only.
    }
    fileCache.set(key, { at: Date.now(), value });
    return value;
  };

  let sessionsCache: { at: number; agent: string; key: string; rows: SessionRow[] } = {
    at: 0,
    agent: "",
    key: "",
    rows: [],
  };
  const recentSessions = async (agent: string, key: string): Promise<SessionRow[]> => {
    if (
      sessionsCache.agent === agent &&
      sessionsCache.key === key &&
      Date.now() - sessionsCache.at < 15_000
    ) {
      return sessionsCache.rows;
    }
    try {
      const listed = (await kit.request(
        "sessions.list",
        { agentId: agent, limit: 200 },
        10_000,
      )) as {
        sessions?: Array<{
          key?: string;
          archivedAt?: unknown;
          updatedAt?: number;
          label?: string;
          displayName?: string;
          derivedTitle?: string;
        }>;
      };
      sessionsCache = {
        at: Date.now(),
        agent,
        key,
        rows: (listed?.sessions || [])
          .filter(
            (item) =>
              item?.key &&
              item.key !== key &&
              !/:subagent:/i.test(item.key) &&
              !isTemp(item.key) &&
              !item.archivedAt,
          )
          .toSorted((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          .map((item) => {
            const rawCandidates = [item.label, item.displayName, item.derivedTitle];
            const picked = rawCandidates
              .map((value) => String(value || "").trim())
              .find((value) => value && value !== item.key && !/^agent:[a-z0-9_-]+:/i.test(value));
            return {
              key: String(item.key),
              title: picked || "新会话",
            };
          }),
      };
    } catch {
      // Never reuse a different session or agent's results when the gateway fails.
      return [];
    }
    return sessionsCache.rows;
  };

  const mentionCandidates: Mentions["mentionCandidates"] = async (
    query,
    { key, agent } = { key: kit.currentKey(), agent: kit.currentAgent() },
  ) => {
    const [files, sessions] = await Promise.all([
      projectFiles(key),
      (async () => {
        if (!query) {
          return (await recentSessions(agent, key)).slice(0, 6);
        }
        const mode = kit.sidebarMode() || "chat";
        try {
          const found = (await kit.request(
            "pinkie.session.search",
            { agentId: agent, mode, query, limit: 8 },
            5000,
          )) as { ok?: boolean; results?: Array<{ key: string; title?: string }> };
          if (found?.ok) {
            return (found.results || [])
              .filter((item) => item.key !== key && !isTemp(item.key))
              .map((item) => ({ key: item.key, title: item.title || "新会话" }));
          }
        } catch {
          // Fall back to the recent list.
        }
        return (await recentSessions(agent, key))
          .filter((item) => mentionFuzzyScore(item.title, query))
          .slice(0, 6);
      })(),
    ]);
    const fileHits = files.bound
      ? files.files
          .map((path) => ({ path, score: mentionFuzzyScore(path, query) }))
          .filter((item) => item.score)
          .toSorted((a, b) => b.score - a.score || a.path.length - b.path.length)
          .slice(0, 6)
      : [];
    return { bound: files.bound, files: fileHits, sessions: sessions.slice(0, 6) };
  };

  const highlight = () => {
    mentionUi?.items.forEach((item, index) =>
      item.setAttribute("aria-selected", String(index === mentionUi?.active)),
    );
    mentionUi?.items[mentionUi.active]?.scrollIntoView?.({ block: "nearest" });
  };

  const setInputValue = (input: HTMLTextAreaElement, value: string, caret: number) => {
    const state = stateOf(input);
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (state) {
      state.chatMessage = value;
    }
    input.setSelectionRange(caret, caret);
  };

  const paintMentionTags: Mentions["paintMentionTags"] = (input) => {
    const shell = input?.closest(".agent-chat__input");
    if (!shell) {
      return;
    }
    let strip = shell.querySelector<HTMLElement>(":scope > .pinkie-mention-tags");
    const used = [...mentionMap(mentionKey(input))].filter(([label]) =>
      input.value.includes(label),
    );
    if (!used.length) {
      strip?.remove();
      return;
    }
    if (!strip) {
      strip = kit.el("div", "pinkie-mention-tags");
      shell.insertBefore(strip, shell.querySelector(".agent-chat__composer-input-row"));
    }
    strip.replaceChildren(
      ...used.map(([label, item]) => {
        const tag = kit.el("span", `pinkie-mention-tag pinkie-mention-tag--${item.kind}`);
        tag.append(
          kit.el(
            "span",
            "",
            item.kind === "file"
              ? `📄 ${item.path.split("/").pop()}`
              : `💬 ${clip(item.title, 20)}`,
          ),
        );
        tag.append(
          kit.button(
            `移除提及 ${label}`,
            "pinkie-mention-tag__x",
            () => {
              setInputValue(
                input,
                input.value.split(`${label} `).join("").split(label).join(""),
                input.value.length,
              );
              paintMentionTags(input);
            },
            "×",
          ),
        );
        return tag;
      }),
    );
  };

  const keepMentions: Mentions["keepMentions"] = (key, blocks) => {
    for (const block of blocks) {
      const ref = parseMentionBlock(block);
      if (ref) {
        mentionMap(key).set(
          ref.label,
          ref.kind === "file"
            ? { kind: "file", path: ref.path }
            : { kind: "session", key: ref.key ?? "", title: ref.title, block },
        );
      }
    }
    // The composer shows the text on its next render; tag it then.
    win.requestAnimationFrame(() => {
      const input = kit.pane()?.querySelector<HTMLTextAreaElement>(COMPOSER_TEXTAREA);
      if (input && mentionKey(input) === key) {
        paintMentionTags(input);
      }
    });
  };

  const pick: Mentions["pick"] = (index) => {
    if (!mentionUi || !stillCurrent(mentionUi)) {
      closeMentions();
      return;
    }
    const { input, start, caret, value, key, items } = mentionUi;
    const option = items[index];
    closeMentions();
    if (!option) {
      return;
    }
    const kind = option.dataset.kind;
    const path = option.dataset.path || "";
    const title = option.dataset.title || "";
    const label = kind === "file" ? `@${path}` : sessionMentionLabel(title);
    mentionMap(key).set(
      label,
      kind === "file"
        ? { kind: "file", path }
        : { kind: "session", key: option.dataset.key || "", title },
    );
    const next = `${value.slice(0, start)}${label} ${value.slice(caret)}`;
    setInputValue(input, next, start + label.length + 1);
    paintMentionTags(input);
  };

  const showMentions: Mentions["showMentions"] = async (input) => {
    closeMentions();
    const found = queryOf(input);
    if (!found || doc.activeElement !== input) {
      return;
    }
    const panel = kit.el("div", "pinkie-mention");
    panel.setAttribute("role", "listbox");
    panel.setAttribute("aria-label", "提及文件或会话");
    // The home Enter handler checks this marker even while results are pending.
    panel.hidden = true;
    doc.body.append(panel);
    const ui: MentionUi = {
      panel,
      input,
      value: input.value,
      caret: input.selectionStart ?? input.value.length,
      start: found.start,
      key: mentionKey(input),
      route: kit.currentKey(),
      agent: kit.currentAgent(),
      items: [],
      active: 0,
    };
    mentionUi = ui;
    const data = await mentionCandidates(found.query, ui);
    if (mentionUi !== ui) {
      return;
    }
    if (!stillCurrent(ui)) {
      closeMentions();
      return;
    }
    panel.hidden = false;
    const items: HTMLElement[] = [];
    const section = <T>(label: string, rows: T[], render: (row: T) => HTMLElement) => {
      if (!rows.length) {
        return;
      }
      ui.panel.append(kit.el("div", "pinkie-mention__group", label));
      for (const row of rows) {
        const option = render(row);
        option.setAttribute("role", "option");
        option.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          if (mentionUi === ui) {
            pick(items.indexOf(option));
          }
        });
        items.push(option);
        ui.panel.append(option);
      }
    };
    if (data.bound) {
      section("文件", data.files, (row) => {
        const option = kit.el("div", "pinkie-mention__item");
        option.dataset.kind = "file";
        option.dataset.path = row.path;
        option.append(
          kit.el("span", "pinkie-mention__icon", "📄"),
          kit.el("span", "pinkie-mention__label", row.path.split("/").pop()),
          kit.el("span", "pinkie-mention__hint", row.path),
        );
        return option;
      });
    }
    section("会话", data.sessions, (row) => {
      const option = kit.el("div", "pinkie-mention__item");
      option.dataset.kind = "session";
      option.dataset.key = row.key;
      option.dataset.title = row.title;
      option.append(
        kit.el("span", "pinkie-mention__icon", "💬"),
        kit.el("span", "pinkie-mention__label", clip(row.title, 36)),
      );
      return option;
    });
    if (!items.length) {
      ui.panel.append(
        kit.el(
          "div",
          "pinkie-mention__empty",
          data.bound ? "没有匹配的文件或会话" : "没有匹配的会话（绑定项目后还能提及文件）",
        ),
      );
    }
    ui.items = items;
    ui.active = 0;
    highlight();
    const rect =
      input.closest(".agent-chat__composer-shell, .agent-chat__input")?.getBoundingClientRect() ??
      input.getBoundingClientRect();
    ui.panel.style.left = `${Math.round(rect.left + 12)}px`;
    ui.panel.style.bottom = `${Math.round(win.innerHeight - rect.top + 6)}px`;
    ui.panel.style.width = `${Math.min(420, Math.round(rect.width - 24))}px`;
  };

  const expandMentions: Mentions["expandMentions"] = async (text, key) => {
    const used = [...mentionMap(key)].filter(([label]) => text.includes(label));
    if (!used.length) {
      return { text, attachments: [] };
    }
    const blocks: string[] = [];
    const attachments: ChatAttachment[] = [];
    for (const [label, item] of used) {
      if (item.kind === "session") {
        if (item.block) {
          blocks.push(item.block);
          continue;
        }
        const digest = (await kit.rpcOk(
          "pinkie.session.digest",
          { key: item.key, maxChars: 2000 },
          20_000,
        )) as { title?: string; excerpt?: string };
        blocks.push(
          sessionMentionBlock({
            label,
            title: digest.title || item.title,
            excerpt: digest.excerpt || "",
            key: item.key,
          }),
        );
      } else {
        blocks.push(fileMentionNote(item.path));
        try {
          const read = (await kit.request(
            "pinkie.fs.read",
            { sessionKey: key, path: item.path },
            15_000,
          )) as {
            content?: unknown;
            text?: unknown;
            size?: number;
          };
          const content =
            typeof read?.content === "string"
              ? read.content
              : typeof read?.text === "string"
                ? read.text
                : null;
          const chatOnlyFn = kit.target[CHAT_ONLY_KEY];
          const chatOnly =
            typeof chatOnlyFn === "function" &&
            (chatOnlyFn as (k: string) => unknown)(key) === true;
          if (content !== null && (chatOnly || (read.size || content.length) < 100 * 1024)) {
            const name = item.path.split("/").pop() || "file.txt";
            attachments.push({
              id: `att-mention-${Math.random().toString(36).slice(2, 8)}`,
              mimeType: "text/plain",
              fileName: /\.(txt|md|csv|json|log)$/i.test(name) ? name : `${name}.txt`,
              sizeBytes: new TextEncoder().encode(content).length,
              dataUrl: `data:text/plain;base64,${utf8Base64(content)}`,
            });
          }
        } catch {
          // The path note above still tells the model which file was meant.
        }
      }
    }
    return { text: `${text}\n\n${blocks.join("\n\n")}`, attachments };
  };

  let sendingExpanded = false;
  const sendWithMentions: Mentions["sendWithMentions"] = async (input) => {
    const state = stateOf(input);
    const key = state?.sessionKey || kit.currentKey();
    if (!state || typeof state.handleSendChat !== "function") {
      return false;
    }
    if (sendingExpanded || isDispatchSavePending(key)) {
      return true;
    }
    sendingExpanded = true;
    try {
      const pastes = pasteItems(state);
      const expanded = await expandMentions(input.value, key);
      let { text } = expanded;
      if (pastes.length) {
        text = foldPastes(text, pastes);
        state.chatAttachments = (state.chatAttachments || []).filter(
          (item) => !pastes.includes(item),
        );
      }
      if (expanded.attachments.length) {
        state.chatAttachments = [...(state.chatAttachments || []), ...expanded.attachments];
      }
      mentionMap(key).clear();
      paintMentionTags(input);
      await state.handleSendChat(text, { restoreDraft: true });
      setInputValue(input, "", 0);
      return true;
    } catch (error) {
      kit.toast(`提及的内容没取到：${(error as Error)?.message || "请稍后再试"}`);
      return true;
    } finally {
      sendingExpanded = false;
    }
  };

  const hasMentions: Mentions["hasMentions"] = (input) =>
    [...mentionMap(mentionKey(input))].some(([label]) => input.value.includes(label)) ||
    pasteItems(stateOf(input)).length > 0;

  const composerOf = (event: Event) =>
    (event.target as Element | null)?.closest?.<HTMLTextAreaElement>(COMPOSER_TEXTAREA) ?? null;

  const onInput = (event: Event) => {
    const input = composerOf(event);
    if (!input) {
      return;
    }
    if (input === doc.activeElement) {
      void showMentions(input);
    }
    paintMentionTags(input);
  };
  const takeMentionKey = (event: KeyboardEvent) => {
    const ui = mentionUi;
    if (!ui || event.target !== ui.input) {
      return;
    }
    if (!stillCurrent(ui)) {
      closeMentions();
      return;
    }
    if (
      (event.key === "Enter" || event.key === "Tab") &&
      !event.isComposing &&
      event.keyCode !== 229
    ) {
      // During lookup consume an unshifted Enter, but keep ordinary Tab navigation.
      if (ui.panel.hidden ? event.key !== "Enter" || event.shiftKey : !ui.items.length) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!ui.panel.hidden) {
        pick(ui.active);
      }
    }
  };
  const onWindowKeydown = (event: KeyboardEvent) => {
    // The later side-by-side listener also runs in window capture.
    if (event.key === "Enter") {
      takeMentionKey(event);
    }
  };
  const onKeydown = (event: KeyboardEvent) => {
    const input = composerOf(event);
    if (!input) {
      return;
    }
    if (mentionUi && !stillCurrent(mentionUi)) {
      closeMentions();
    }
    const composing = event.isComposing || event.keyCode === 229;
    if (mentionUi && mentionUi.items.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const n = mentionUi.items.length;
        mentionUi.active = (mentionUi.active + (event.key === "ArrowDown" ? 1 : -1) + n) % n;
        highlight();
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        takeMentionKey(event);
        return;
      }
    }
    if (mentionUi && event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeMentions();
      return;
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !composing &&
      !sendingExpanded &&
      hasMentions(input)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void sendWithMentions(input);
    }
  };
  const onClick = (event: MouseEvent) => {
    const send = (event.target as Element | null)?.closest?.(".chat-send-btn");
    if (
      !send ||
      sendingExpanded ||
      /--(?:stop|voice|laolao-dictation|queue)\b/.test(send.className)
    ) {
      return;
    }
    const input =
      send.closest("openclaw-chat-pane")?.querySelector<HTMLTextAreaElement>(COMPOSER_TEXTAREA) ??
      kit.pane()?.querySelector<HTMLTextAreaElement>(COMPOSER_TEXTAREA);
    if (!input || !hasMentions(input)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    void sendWithMentions(input);
  };
  const onFocusout = (event: FocusEvent) => {
    if (event.target === mentionUi?.input) {
      closeMentions();
    }
  };
  const onSelectionChange = () => {
    if (mentionUi && !stillCurrent(mentionUi)) {
      closeMentions();
    }
  };
  const sessionEvents = ["pinkie:session-selected", "popstate", "laolao:modechange"];
  const bind = () => {
    doc.addEventListener("input", onInput, true);
    doc.addEventListener("keydown", onKeydown, true);
    win.addEventListener("keydown", onWindowKeydown, true);
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("focusout", onFocusout);
    doc.addEventListener("selectionchange", onSelectionChange);
    for (const event of sessionEvents) {
      win.addEventListener(event, closeMentions);
    }
    return () => {
      doc.removeEventListener("input", onInput, true);
      doc.removeEventListener("keydown", onKeydown, true);
      win.removeEventListener("keydown", onWindowKeydown, true);
      doc.removeEventListener("click", onClick, true);
      doc.removeEventListener("focusout", onFocusout);
      doc.removeEventListener("selectionchange", onSelectionChange);
      for (const event of sessionEvents) {
        win.removeEventListener(event, closeMentions);
      }
      closeMentions();
    };
  };

  return {
    mentionMap,
    mentionCandidates,
    showMentions,
    closeMentions,
    pick,
    paintMentionTags,
    keepMentions,
    expandMentions,
    sendWithMentions,
    hasMentions,
    isOpen: () => Boolean(mentionUi),
    isSending: () => sendingExpanded,
    bind,
  };
}
