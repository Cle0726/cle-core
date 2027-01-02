// Pure path / label helpers migrated from super-pinkie's
// ui/injections/laolao-material-preview.js (K6-18 settings family).
// No DOM, no window globals, no timers, no native bridge calls.

export const PREVIEWABLE = new Map<string, string>([
  ["pdf", "pdf"],
  ["docx", "word"],
  ["xlsx", "sheet"],
  ["pptx", "slides"],
  ["html", "html"],
  ["htm", "html"],
  ["png", "image"],
  ["jpg", "image"],
  ["jpeg", "image"],
  ["gif", "image"],
  ["webp", "image"],
  ["avif", "image"],
  ["bmp", "image"],
  ["tif", "image"],
  ["tiff", "image"],
  ["heic", "image"],
  ["heif", "image"],
  ["svg", "image"],
  ["mp4", "video"],
  ["mov", "video"],
  ["m4v", "video"],
  ["webm", "video"],
  ["mp3", "audio"],
  ["m4a", "audio"],
  ["wav", "audio"],
  ["md", "text"],
  ["markdown", "text"],
  ["txt", "text"],
  ["text", "text"],
  ["log", "text"],
  ["csv", "text"],
  ["tsv", "text"],
  ["json", "text"],
  ["yaml", "text"],
  ["yml", "text"],
  ["xml", "text"],
  ["toml", "text"],
  ["ini", "text"],
  ["conf", "text"],
  ["swift", "text"],
  ["py", "text"],
  ["js", "text"],
  ["mjs", "text"],
  ["cjs", "text"],
  ["ts", "text"],
  ["tsx", "text"],
  ["jsx", "text"],
  ["css", "text"],
  ["scss", "text"],
  ["sh", "text"],
  ["bash", "text"],
  ["zsh", "text"],
  ["c", "text"],
  ["h", "text"],
  ["cpp", "text"],
  ["hpp", "text"],
  ["rs", "text"],
  ["go", "text"],
  ["java", "text"],
  ["kt", "text"],
  ["rb", "text"],
  ["php", "text"],
  ["sql", "text"],
  ["diff", "text"],
  ["patch", "text"],
  ["plist", "text"],
]);

export function extensionOf(value: unknown): string {
  const match = String(value ?? "")
    .trim()
    .match(/\.([a-z0-9]+)(?:[?#].*)?$/i);
  return match ? match[1].toLowerCase() : "";
}

export function previewKind(value: unknown): string {
  return PREVIEWABLE.get(extensionOf(value)) ?? "external";
}

/** POSIX absolute, Windows drive path or `~/...`. */
export function isAbsolute(value: string): boolean {
  return /^(?:\/|[A-Za-z]:[\\/])/.test(value);
}

export function revealLabel(userAgent: string): string {
  return /Windows/i.test(userAgent) ? "在文件夹中显示" : "在访达中显示";
}

export function typeLabel(kind: string): string {
  return (
    (
      {
        pdf: "文档",
        word: "Word 正文",
        sheet: "表格",
        slides: "演示文稿",
        html: "网页",
        image: "图片",
        video: "视频",
        audio: "音频",
        text: "文本",
      } as Record<string, string>
    )[kind] ?? "文件"
  );
}

export function deliveryType(path: string, kind: string): string {
  return (
    (
      {
        ppt: "演示文稿",
        pptx: "演示文稿",
        doc: "文档",
        docx: "文档",
        xls: "表格",
        xlsx: "表格",
        zip: "压缩包",
        tar: "压缩包",
        gz: "压缩包",
      } as Record<string, string>
    )[extensionOf(path)] ?? typeLabel(kind)
  );
}

/** Trim quotes and trailing punctuation / CJK sentence marks, but only accept
 *  an absolute or home-relative path. */
export function normalizePath(value: unknown): string | null {
  let path = String(value ?? "")
    .trim()
    .replace(/^[`'"“‘]+|[`'"”’]+$/g, "");
  path = path.replace(/[.,;:!?，。；：！？）》】]+$/g, "");
  return isAbsolute(path) || path.startsWith("~/") ? path : null;
}

export type MaterialTarget = { path: string; name: string; kind: string };

export function targetFromPath(path: unknown): MaterialTarget | null {
  const normalized = normalizePath(path);
  if (!normalized) {
    return null;
  }
  return {
    path: normalized,
    name: normalized.split(/[\\/]/).pop() || normalized,
    kind: previewKind(normalized),
  };
}

/** Pull a path out of a text selection / chat bubble; null when nothing looks
 *  like a path. Root-relative app routes are deliberately not matched. */
export function pathFromText(value: unknown): string | null {
  const text = String(value ?? "").trim();
  const exact = normalizePath(text);
  if (exact) {
    return exact;
  }
  const candidate = text.match(
    /(?:~[\\/]|\/(?:Users|home)\/[^\s/]+\/|\/Volumes\/[^/\r\n<>"'`]+\/|[A-Za-z]:[\\/])[^\r\n<>"'`]+/i,
  )?.[0];
  return normalizePath(candidate);
}

/** Resolve a relative path (such as `三维实训台/report.js` or
 *  `技能大赛/备赛记录/T6汇报讲稿_优化版v2.md`) against one or more bound project
 *  or workspace roots, including stripping a duplicated leading root folder name. */
export function resolveRelativeFileCandidates(
  rawPath: unknown,
  roots: readonly string[],
): MaterialTarget[] {
  let clean = String(rawPath ?? "")
    .trim()
    .replace(/^[`'"“‘]+|[`'"”’]+$/g, "")
    .replace(/[.,;:!?，。；：！？）》】]+$/g, "");
  if (!clean || /[\r\n\t\0]/.test(clean) || clean.includes("://")) {
    return [];
  }
  const absolute = targetFromPath(clean);
  if (absolute) {
    return [absolute];
  }
  clean = clean.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  if (!clean) {
    return [];
  }
  const segments = clean.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return [];
  }
  const seen = new Set<string>();
  const targets: MaterialTarget[] = [];
  const push = (candidatePath: string): void => {
    if (seen.has(candidatePath)) {
      return;
    }
    const target = targetFromPath(candidatePath);
    if (!target) {
      return;
    }
    seen.add(candidatePath);
    targets.push(target);
  };
  for (const rawRoot of roots) {
    const normalizedRoot = normalizePath(rawRoot);
    if (!normalizedRoot) {
      continue;
    }
    const sep = normalizedRoot.includes("\\") && !normalizedRoot.includes("/") ? "\\" : "/";
    const rootTrimmed = normalizedRoot.replace(/[\\/]+$/, "");
    const join = (rel: string): string =>
      `${rootTrimmed}${sep}${sep === "\\" ? rel.replaceAll("/", "\\") : rel}`;
    push(join(clean));
    const rootBase = rootTrimmed.split(/[\\/]/).pop() ?? "";
    if (rootBase && clean.startsWith(`${rootBase}/`) && clean.length > rootBase.length + 1) {
      push(join(clean.slice(rootBase.length + 1)));
    }
  }
  return targets;
}

/** Clamp a remembered panel size to the usable window bounds. */
export function clampSize(value: unknown, minimum: number, maximum: number): number {
  return Math.max(Math.min(minimum, maximum), Math.min(Number(value) || minimum, maximum));
}

export function previewBounds(
  innerWidth: number,
  innerHeight: number,
  margin = 16,
): { maxWidth: number; maxHeight: number } {
  return {
    maxWidth: Math.max(280, innerWidth - margin * 2),
    maxHeight: Math.max(240, innerHeight - margin * 2),
  };
}

/** Human-readable file size in the injection's own units. */
export function sizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "";
  }
  if (bytes < 1024) {
    return `${bytes} 字节`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} 千字节`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / 1048576).toFixed(1)} 兆字节`;
  }
  return `${(bytes / 1073741824).toFixed(1)} 吉字节`;
}

export function nextRequestId(now: number, sequence: number): string {
  return `material-${now.toString(36)}-${sequence.toString(36)}`;
}
