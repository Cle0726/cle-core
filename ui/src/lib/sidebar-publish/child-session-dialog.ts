import type { SidebarChildSessionOptions, SidebarGwRequest } from "./sidebar-publish.ts";

type Actions = {
  request: SidebarGwRequest;
  navigate(key: string): void;
  invalidate(): void;
  isCurrent(): boolean;
};

/** Native counterpart of the old child-session form. Opening is read-only;
 * only explicit submission uses the existing start.user contract. */
export function openChildSessionDialog(
  parentKey: string,
  parentTitle: string,
  options: SidebarChildSessionOptions,
  actions: Actions,
): () => void {
  const { fromMessage = false, forkAt = "", returnFocus } = options;
  const href = location.href;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const mask = el("div", "laolao-modal-mask");
  mask.setAttribute("data-k6-sidebar-native", "");
  const form = el("form", "laolao-modal pinkie-child-dialog");
  form.setAttribute("role", "dialog");
  form.setAttribute("aria-modal", "true");
  form.setAttribute("aria-label", "开子会话");
  const taskLabel = el("label", "", "要它做什么");
  const task = el("textarea");
  task.rows = 5;
  task.maxLength = 4000;
  task.required = true;
  task.setAttribute("aria-label", "要子会话做什么");
  taskLabel.append(task);
  const nameLabel = el("label", "", "名字（选填）");
  const name = el("input");
  name.maxLength = 120;
  name.setAttribute("aria-label", "子会话名字");
  nameLabel.append(name);
  const choices = el("fieldset");
  choices.append(el("legend", "", "带哪些记录"));
  const radio = (value: string, text: string, checked: boolean) => {
    const label = el("label");
    const input = el("input");
    input.type = "radio";
    input.name = "context";
    input.value = value;
    input.checked = checked;
    input.disabled = fromMessage;
    input.setAttribute("aria-label", text);
    label.append(input, document.createTextNode(text));
    choices.append(label);
  };
  radio("fork", "带上这里的记录", true);
  radio("fresh", "只带这句话", false);
  if (fromMessage) {
    choices.append(
      el(
        "p",
        "laolao-modal__body",
        forkAt ? "会带上到这条消息为止的记录。" : "暂时无法定位这条消息，会带上整段记录。",
      ),
    );
  }
  const error = el("p", "laolao-modal__error");
  error.setAttribute("role", "status");
  error.hidden = true;
  const buttons = el("div", "laolao-modal__buttons");
  const cancel = el("button", "laolao-modal__btn", "取消");
  cancel.type = "button";
  cancel.setAttribute("aria-label", "取消开子会话");
  const start = el("button", "laolao-modal__btn pinkie-child-dialog__start", "开始");
  start.type = "submit";
  start.setAttribute("aria-label", "开始子会话");
  buttons.append(cancel, start);
  form.append(
    el("h3", "laolao-modal__title", "开子会话"),
    el("p", "laolao-modal__body", "来自：" + parentTitle),
    taskLabel,
    nameLabel,
    choices,
    error,
    buttons,
  );
  mask.append(form);
  document.body.append(mask);
  let closed = false;
  const close = (restore = false) => {
    if (closed) {
      return;
    }
    closed = true;
    const owned = form.contains(document.activeElement);
    mask.remove();
    if (
      restore &&
      owned &&
      href === location.href &&
      returnFocus?.isConnected &&
      !returnFocus.closest("[inert]")
    ) {
      const target = returnFocus.getClientRects().length
        ? returnFocus
        : returnFocus
            .closest(".session-row-host")
            ?.querySelector<HTMLElement>("a.sidebar-recent-session__link");
      if (target?.getClientRects().length) {
        target.focus({ preventScroll: true });
      }
    }
  };
  cancel.addEventListener("click", () => close(true));
  mask.addEventListener("pointerdown", (event) => {
    if (event.target === mask) {
      close(true);
    }
  });
  form.addEventListener("keydown", (event) => {
    // oxlint-disable-next-line unicorn/prefer-keyboard-event-key -- IME 229 can survive an incorrect isComposing flag.
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (closed || start.disabled) {
      return;
    }
    if (!actions.isCurrent() || href !== location.href) {
      close();
      return;
    }
    const prompt = task.value;
    if (!prompt.trim()) {
      task.focus();
      return;
    }
    if (prompt.length > task.maxLength || name.value.length > name.maxLength) {
      return;
    }
    const context = fromMessage
      ? "fork"
      : form.querySelector<HTMLInputElement>('input[name="context"]:checked')?.value;
    const payload = {
      parentKey,
      prompt,
      context,
      ...(name.value.trim() ? { title: name.value.trim() } : {}),
      ...(fromMessage && forkAt ? { forkAt } : {}),
    };
    start.disabled = true;
    error.hidden = true;
    try {
      const result = (await actions.request("pinkie.session.start.user", payload, 45_000)) as {
        ok?: boolean;
        key?: string;
        error?: string;
      } | null;
      if (closed || !actions.isCurrent() || href !== location.href) {
        close();
        return;
      }
      if (result?.ok === false) {
        throw new Error(result.error || "子会话没有开成");
      }
      if (!result?.key) {
        throw new Error("没有取得子会话");
      }
      close();
      actions.invalidate();
      actions.navigate(result.key);
    } catch (failure) {
      if (closed || !actions.isCurrent() || href !== location.href) {
        close();
        return;
      }
      error.textContent = failure instanceof Error ? failure.message : "子会话没有开成，请再试一次";
      error.hidden = false;
      start.disabled = false;
    }
  });
  task.focus();
  return () => close();
}
