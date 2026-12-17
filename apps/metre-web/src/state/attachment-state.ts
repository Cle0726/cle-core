// Pure attachment pre-processing state for the Metre composer (dispatched K8-3 slice,
// scoped to `apps/metre-web/src/components/attachments/` and this sibling state module):
// drag-drop / clipboard-paste candidate files are classified by type, validated against
// an explicit per-file size cap and a total-count cap, deduplicated by name+size, and
// their display names are sanitized against path-separator and control-character
// spoofing before ever reaching a Lit view.
//
// Zero DOM, zero gateway access, zero third-party brand names. Every rejection carries an
// explicit Chinese user-facing reason -- a file is never silently dropped. The Lit
// component in `components/attachments/metre-attachment-tray.ts` only renders the model
// this module produces and forwards remove intents as a `CustomEvent`; it holds no
// decision logic of its own so every branch here is unit-testable without a DOM.

export type AttachmentKind = "image" | "code" | "document" | "unknown";

export interface AttachmentFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly mimeType?: string;
}

export interface AttachmentEntry {
  readonly file: AttachmentFile;
  readonly kind: AttachmentKind;
  /** Path-separator- and control-character-stripped name safe to render in the tray. */
  readonly displayName: string;
}

export interface AttachmentModel {
  readonly entries: readonly AttachmentEntry[];
}

export const INITIAL_ATTACHMENT_MODEL: AttachmentModel = { entries: [] };

/** Per-file size cap, in bytes. */
export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;

/** Total number of attachments the tray will hold at once. */
export const MAX_ATTACHMENT_COUNT = 10;

export interface AttachmentRejection {
  readonly file: AttachmentFile;
  readonly reason: string;
}

export interface AttachmentAddResult {
  readonly model: AttachmentModel;
  readonly accepted: readonly AttachmentEntry[];
  readonly rejected: readonly AttachmentRejection[];
}

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico",
]);

const CODE_EXTENSIONS: ReadonlySet<string> = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "java", "go", "rs",
  "c", "cpp", "h", "hpp", "cs", "rb", "php", "sh", "json", "yaml",
  "yml", "css", "html", "sql",
]);

const DOCUMENT_EXTENSIONS: ReadonlySet<string> = new Set([
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv",
]);

function extensionOf(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx <= 0 || idx === name.length - 1) {
    return "";
  }
  return name.slice(idx + 1).toLowerCase();
}

/** Classifies a file into one of the four tray buckets by its extension alone. */
export function classifyAttachment(file: AttachmentFile): AttachmentKind {
  const ext = extensionOf(file.name);
  if (IMAGE_EXTENSIONS.has(ext)) {
    return "image";
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return "code";
  }
  if (DOCUMENT_EXTENSIONS.has(ext)) {
    return "document";
  }
  return "unknown";
}

/**
 * Strips any path segment and C0/DEL control characters so a crafted filename
 * (e.g. `../../etc/passwd` or one carrying control codes) can never spoof a
 * directory segment or inject control codes into the display tray. Falls back
 * to a placeholder when nothing printable survives.
 */
export function sanitizeDisplayName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  // eslint-disable-next-line no-control-regex -- intentionally stripping control characters
  const stripped = base.replace(/[\u0000-\u001f\u007f]/g, "");
  const trimmed = stripped.trim();
  return trimmed.length > 0 ? trimmed : "未命名文件";
}

function sameFile(a: AttachmentFile, b: AttachmentFile): boolean {
  return a.name === b.name && a.size === b.size;
}

function isDuplicateOf(existing: readonly AttachmentEntry[], file: AttachmentFile): boolean {
  return existing.some((entry) => sameFile(entry.file, file));
}

/**
 * Adds candidate files (from a drop or a clipboard paste) to the model,
 * enforcing the per-file size cap and the total-count cap, and skipping
 * duplicates already present (by name+size). Every rejection -- cap, size, or
 * duplicate -- carries an explicit Chinese reason; nothing is ever silently
 * dropped. Files within the same batch are processed in order so a batch that
 * itself contains a duplicate rejects the later occurrence, not the first.
 */
export function addAttachments(
  model: AttachmentModel,
  files: readonly AttachmentFile[],
): AttachmentAddResult {
  const accepted: AttachmentEntry[] = [];
  const rejected: AttachmentRejection[] = [];

  const ids = new Set(model.entries.map((entry) => entry.file.id));
  for (const file of files) {
    if (model.entries.length + accepted.length >= MAX_ATTACHMENT_COUNT) {
      rejected.push({ file, reason: `最多只能添加 ${MAX_ATTACHMENT_COUNT} 个附件` });
      continue;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      const capMb = Math.floor(MAX_FILE_SIZE_BYTES / (1024 * 1024));
      rejected.push({ file, reason: `文件过大（上限 ${capMb}MB）` });
      continue;
    }
    if (isDuplicateOf(model.entries, file) || isDuplicateOf(accepted, file)) {
      rejected.push({ file, reason: "已添加过同名同大小的文件" });
      continue;
    }
    // Removal and content lookup both address a single file by ID.
    if (ids.has(file.id)) {
      rejected.push({ file, reason: "附件标识重复，请重新选择文件" });
      continue;
    }
    ids.add(file.id);
    accepted.push({
      file,
      kind: classifyAttachment(file),
      displayName: sanitizeDisplayName(file.name),
    });
  }

  const nextModel: AttachmentModel =
    accepted.length > 0 ? { entries: [...model.entries, ...accepted] } : model;

  return { model: nextModel, accepted, rejected };
}

/** Removes one attachment by id; returns the same model reference (no-op) if the id isn't present. */
export function removeAttachment(model: AttachmentModel, id: string): AttachmentModel {
  if (!model.entries.some((entry) => entry.file.id === id)) {
    return model;
  }
  return { entries: model.entries.filter((entry) => entry.file.id !== id) };
}

/** Clears every attachment; returns the same model reference (no-op) if already empty. */
export function clearAttachments(model: AttachmentModel): AttachmentModel {
  if (model.entries.length === 0) {
    return model;
  }
  return { entries: [] };
}

export const ATTACHMENT_KIND_LABEL: Readonly<Record<AttachmentKind, string>> = {
  image: "图片",
  code: "代码",
  document: "文档",
  unknown: "未知类型",
};
