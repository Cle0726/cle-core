/**
 * K6: 「回到这一轮之前」 button + confirm box, natively (was
 * super-pinkie `ui/injections/laolao-checkpoint.js` / `.css`). Same classes,
 * copy and order as the legacy injection; the box sits in the shared
 * `openclaw-modal-dialog` (focus trap, Escape) instead of a hand-made mask.
 */
import { html, nothing, type TemplateResult } from "lit";
import "../../../components/modal-dialog.ts";
import {
  CHECKPOINT_BUSY,
  CHECKPOINT_LABEL,
  actionLabel,
  reasonLabel,
} from "../checkpoint-helpers.ts";
import type { CheckpointButtonView, CheckpointDialogView } from "../checkpoint-native.ts";

/** The group's checkpoint target: the last of its entry ids that owns a turn. */
export function checkpointHitFor(
  view: CheckpointButtonView | null | undefined,
  entryIds: readonly string[],
): { entryId: string; turn: number } | null {
  if (!view) {
    return null;
  }
  for (let index = entryIds.length - 1; index >= 0; index -= 1) {
    const entryId = entryIds[index];
    const turn = entryId ? view.targets.get(entryId) : undefined;
    if (turn !== undefined) {
      return { entryId, turn };
    }
  }
  return null;
}

export function renderCheckpointButton(
  view: CheckpointButtonView,
  hit: { entryId: string; turn: number },
): TemplateResult {
  const busy = view.busy;
  return html`<span
    class="pinkie-ckpt"
    data-entry-id=${hit.entryId}
    data-turn=${String(hit.turn)}
    data-busy=${busy ? "1" : nothing}
    ><button
      type="button"
      class="pinkie-ckpt__btn"
      aria-disabled=${busy ? "true" : nothing}
      tabindex=${busy ? "-1" : nothing}
      @click=${(event: Event) => {
        event.stopPropagation();
        if (!busy) {
          view.open(hit.entryId);
        }
      }}
    >
      ${CHECKPOINT_LABEL}</button
    ><span class="pinkie-ckpt__hint">${CHECKPOINT_BUSY}</span></span
  >`;
}

function fileRow(path: string, note: string, extra: unknown = nothing): TemplateResult {
  return html`<li class="pinkie-ckpt-file">
    <code class="pinkie-ckpt-file__path">${path}</code
    ><span class="pinkie-ckpt-file__note">${note}</span>${extra}
  </li>`;
}

function fileGroup<T>(
  title: string,
  items: readonly T[],
  row: (item: T) => TemplateResult,
): TemplateResult | null {
  if (!items.length) {
    return null;
  }
  return html`<section class="pinkie-ckpt-group">
    <h4 class="pinkie-ckpt-group__title">${title}</h4>
    <ul class="pinkie-ckpt-group__list">
      ${items.map(row)}
    </ul>
  </section>`;
}

export function renderCheckpointDialog(
  dialog: CheckpointDialogView | null | undefined,
): TemplateResult | typeof nothing {
  if (!dialog) {
    return nothing;
  }
  const { plan, busy } = dialog;
  const title = `回到第 ${plan.turn} 轮之前`;
  const explanation = `第 ${plan.turn} 轮和之后的对话会撤掉；这几轮里改过的文件会还原。`;
  const cancel = () => {
    if (!busy) {
      dialog.cancel();
    }
  };
  const confirm = (event: Event) => {
    const box = (event.currentTarget as HTMLElement).closest(".pinkie-ckpt-modal");
    const picked = box?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked');
    dialog.confirm([...(picked ?? [])].map((node) => node.value));
  };
  const groups = [
    fileGroup("会还原", plan.restore, (item) => fileRow(item.path, actionLabel(item.action))),
    fileGroup("之后被别处改过（勾上才覆盖）", plan.conflicts, (item) =>
      fileRow(
        item.path,
        actionLabel(item.action),
        html`<label class="pinkie-ckpt-file__pick"
          ><input type="checkbox" value=${item.path} aria-label=${`覆盖 ${item.path}`} /><span
            >覆盖</span
          ></label
        >`,
      ),
    ),
    fileGroup("还原不了", plan.unrecoverable, (item) =>
      fileRow(item.path, reasonLabel(item.reason)),
    ),
  ].filter((group): group is TemplateResult => group !== null);
  return html`<openclaw-modal-dialog
    class="pinkie-ckpt-mask"
    label=${title}
    description=${explanation}
    focus-autofocus
    alert-dialog
    @modal-cancel=${cancel}
    @pointerdown=${(event: PointerEvent) => {
      if (event.target === event.currentTarget) {
        cancel();
      }
    }}
  >
    <div class="laolao-modal pinkie-ckpt-modal">
      <h3 class="laolao-modal__title">${title}</h3>
      <p class="laolao-modal__body">${explanation}</p>
      ${groups.length ? html`<div class="pinkie-ckpt-groups">${groups}</div>` : nothing}
      ${plan.auditIncomplete.length
        ? html`<p class="pinkie-ckpt-note">
            第 ${plan.auditIncomplete.join("、")} 轮用命令改过的文件可能没有全列出来
          </p>`
        : nothing}
      <p class="laolao-modal__error" role="status" ?hidden=${!dialog.error}>${dialog.error}</p>
      <div class="laolao-modal__buttons">
        <button
          type="button"
          class="laolao-modal__btn"
          autofocus
          ?disabled=${busy}
          @click=${cancel}
        >
          算了
        </button>
        <button
          type="button"
          class="laolao-modal__btn laolao-modal__btn--danger"
          ?disabled=${busy}
          @click=${confirm}
        >
          ${busy ? "正在回退…" : CHECKPOINT_LABEL}
        </button>
      </div>
    </div>
  </openclaw-modal-dialog>`;
}
