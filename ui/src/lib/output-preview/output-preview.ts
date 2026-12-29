/** Read-only output preview port of Product laolao-output-preview.js.
 * Bytes enter via the existing versioned RPC/native contracts; no local file reads. */
import { markdownToHtml } from "../../pages/chat/session-tools-export.ts";

export type PreviewVersion = number | string;
export interface PreviewResult {
  ok?: boolean;
  error?: string;
  data?: string;
  mime?: string;
  encoding?: string;
  size?: number;
  v?: PreviewVersion;
  next?: number;
  tooLarge?: boolean;
  unsupported?: boolean;
}
export type PreviewRead = (params: {
  v?: PreviewVersion;
  offset?: number;
}) => Promise<PreviewResult>;
export interface PreviewItem {
  id: string;
  path: string;
  title: string;
  kind?: string;
}
export interface VersionRecord {
  v: PreviewVersion;
  size?: number;
}
export interface PreviewTarget {
  path: string;
  name: string;
  kind?: string;
}
export type ReadRecord = (
  id: string,
  v: PreviewVersion,
  signal?: AbortSignal,
) => Promise<PreviewResult>;
type Row = string[] & { number?: string };
interface CoverState {
  key: string;
  stage: HTMLButtonElement;
  detail: HTMLElement;
  failed?: boolean;
  controller?: AbortController | null;
}
interface PdfViewport {
  width: number;
  height: number;
}
interface PdfPage {
  getViewport(options: { scale: number }): PdfViewport;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): {
    promise: Promise<unknown>;
  };
  cleanup(): void;
}
interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
}
interface PdfApi {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: object): { promise: Promise<PdfDocument>; destroy(): Promise<unknown> };
}
type PreviewWindow = Window & {
  Pinkie?: { outputPreview?: OutputPreviewApi };
  __pinkieAsset?: (path: string) => string;
};
function requireBytes(bytes: Uint8Array | null): Uint8Array {
  if (!bytes) {
    throw new Error("无法读取这份文档，请用默认应用打开。");
  }
  return bytes;
}
type ImportModule = (asset: string) => Promise<unknown>;
const importLocalModule: ImportModule = (asset) => import(/* @vite-ignore */ asset);
export function createOutputPreview(
  win: PreviewWindow = window as PreviewWindow,
  importModule: ImportModule = importLocalModule,
) {
  const window = win;
  const document = win.document;
  function node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string | number,
  ): HTMLElementTagNameMap[K];
  function node(tag: string, text?: string | number): HTMLElement;
  function node(tag: string, text?: string | number): HTMLElement {
    const el = document.createElement(tag);
    if (text !== undefined) {
      el.textContent = String(text);
    }
    return el;
  }
  const maxPreviewBytes = 64 * 1024 * 1024;
  const maxEncodedLength = Math.ceil(maxPreviewBytes / 3) * 4;
  const decode = (b64: string) => {
    if (b64.length > maxEncodedLength) {
      throw invalid();
    }
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  };
  const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const invalid = () => new Error("无法读取这份文档，请用默认应用打开。");

  // Only read requested XML parts. Never unpack paths, dereference external
  // links, evaluate spreadsheets or run macros. Bound both declared and actual output.
  function parts(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = (i: number) => view.getUint16(i, true),
      u32 = (i: number) => view.getUint32(i, true);
    const files = new Map<string, number>();
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) {
      end--;
    }
    if (end < 0 || u32(end) !== 0x06054b50 || u16(end + 10) > 4096) {
      throw invalid();
    }
    let cursor = u32(end + 16);
    for (let n = 0; n < u16(end + 10); n++) {
      if (cursor + 46 > end || u32(cursor) !== 0x02014b50) {
        throw invalid();
      }
      const name = utf8(bytes.subarray(cursor + 46, cursor + 46 + u16(cursor + 28)));
      if (files.has(name)) {
        throw invalid();
      }
      files.set(name, cursor);
      cursor += 46 + u16(cursor + 28) + u16(cursor + 30) + u16(cursor + 32);
    }
    async function read(name: string, limit = 8 * 1024 * 1024) {
      const i = files.get(name);
      if (i === undefined) {
        throw invalid();
      }
      const offset = u32(i + 42),
        size = u32(i + 24),
        compressed = u32(i + 20);
      if (size > limit || offset + 30 > i || u32(offset) !== 0x04034b50 || u16(i + 8) & 1) {
        throw invalid();
      }
      const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
      if (start + compressed > i) {
        throw invalid();
      }
      const raw = bytes.subarray(start, start + compressed);
      if (u16(i + 10) === 0 && size === raw.length) {
        return raw;
      }
      if (u16(i + 10) !== 8) {
        throw invalid();
      }
      const reader = new Blob([Uint8Array.from(raw)])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
      const output = new Uint8Array(size);
      let at = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value.length > size - at) {
            throw invalid();
          }
          output.set(value, at);
          at += value.length;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (at !== size) {
        throw invalid();
      }
      return output;
    }
    async function xml(name: string) {
      const source = utf8(await read(name));
      if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
        throw invalid();
      }
      const doc = new DOMParser().parseFromString(source, "application/xml");
      if (doc.querySelector("parsererror")) {
        throw invalid();
      }
      return doc;
    }
    return { xml, read, has: (name: string) => files.has(name) };
  }

  const tags = (doc: Document | Element, name: string) => doc.getElementsByTagNameNS("*", name);
  const runs = (block: Element) => Array.from(tags(block, "t"), (n) => n.textContent).join("");
  const control = (text: string, fn: (event: MouseEvent) => void) => {
    const button = node("button", text);
    button.type = "button";
    button.addEventListener("click", fn);
    return button;
  };
  const maxRows = 2000,
    maxColumns = 80;
  function grid(host: HTMLElement, rows: Row[], truncated = false) {
    if (!rows.length) {
      host.append(node("p", "空表格"));
      return;
    }
    const table = node("table"),
      frame = node("div"),
      pager = node("div");
    frame.className = "pinkie-doc-scroll";
    pager.className = "pinkie-doc-actions";
    frame.append(table);
    const width = Math.max(1, ...rows.map((row) => row.length));
    let start = 0;
    const previous = control("上一页", () => {
      start -= 50;
      show();
    });
    const next = control("下一页", () => {
      start += 50;
      show();
    });
    const status = node("span");
    function show() {
      table.replaceChildren();
      const header = table.insertRow();
      header.append(node("th", "#"));
      for (let c = 0; c < width; c++) {
        const high = Math.floor(c / 26);
        header.append(
          node(
            "th",
            (high ? String.fromCharCode(64 + high) : "") + String.fromCharCode(65 + (c % 26)),
          ),
        );
      }
      const end = Math.min(start + 50, rows.length);
      for (let i = start; i < end; i++) {
        const tr = table.insertRow();
        tr.append(node("th", rows[i].number || i + 1));
        for (let j = 0; j < width; j++) {
          tr.insertCell().textContent = rows[i][j] ?? "";
        }
      }
      status.textContent = start + 1 + "–" + end + " / " + rows.length + " 行";
      previous.disabled = start === 0;
      next.disabled = end >= rows.length;
      frame.scrollTop = frame.scrollLeft = 0;
    }
    if (rows.length > 50) {
      pager.append(previous, next);
    }
    pager.append(status);
    if (truncated) {
      pager.append(node("small", "仅显示部分数据"));
    }
    host.append(pager, frame);
    show();
  }

  function delimited(
    host: HTMLElement | null,
    source: string,
    delimiter: string,
    limit = maxRows,
  ): Row[] {
    if (source.length > 4 * 1024 * 1024) {
      throw invalid();
    }
    const rows: Row[] = [];
    let quoted = false,
      value = "",
      row: Row = [],
      truncated = false;
    function field() {
      if (row.length < maxColumns) {
        row.push(value);
      } else {
        truncated = true;
      }
      value = "";
    }
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (quoted && c === '"' && source[i + 1] === '"') {
        value += '"';
        i++;
      } else if (c === '"' && (quoted || !value)) {
        quoted = !quoted;
      } else if (!quoted && c === delimiter) {
        field();
      } else if (!quoted && (c === "\r" || c === "\n")) {
        if (c === "\r" && source[i + 1] === "\n") {
          i++;
        }
        field();
        rows.push(row);
        row = [];
        if (rows.length >= limit) {
          truncated ||= i < source.length - 1;
          break;
        }
      } else {
        value += c;
      }
    }
    if (row.length || value) {
      field();
      rows.push(row);
    }
    if (host) {
      grid(host, rows, truncated);
    }
    return rows;
  }

  function sheet(
    host: HTMLElement | null,
    doc: Document,
    strings: string[],
    limit = maxRows,
  ): Row[] {
    const rows: Row[] = [];
    let truncated = false,
      remaining = 2000000;
    for (const line of tags(doc, "row")) {
      if (rows.length >= limit || remaining <= 0) {
        truncated = true;
        break;
      }
      const values: Row = [];
      values.number = line.getAttribute("r") || undefined;
      for (const cell of line.children) {
        if (cell.localName !== "c") {
          continue;
        }
        const letters = /^([A-Z]{1,3})\d+$/.exec(cell.getAttribute("r") || "")?.[1];
        const col = letters
          ? [...letters].reduce((v, c) => v * 26 + c.charCodeAt(0) - 64, 0) - 1
          : values.length;
        if (col >= maxColumns) {
          truncated = true;
          continue;
        }
        const type = cell.getAttribute("t");
        const raw = tags(cell, "v")[0]?.textContent;
        let text = raw ?? "";
        if (type === "s") {
          text = strings[Number(raw)] ?? "";
        }
        if (type === "inlineStr") {
          text = runs(cell);
        }
        if (type === "b") {
          text = raw === "1" ? "TRUE" : "FALSE";
        }
        if (raw == null && tags(cell, "f").length) {
          text = "=" + tags(cell, "f")[0].textContent;
        }
        if (text.length > Math.min(32768, remaining)) {
          truncated = true;
        }
        values[col] = text.slice(0, Math.min(32768, remaining));
        remaining -= values[col].length;
        if (!remaining) {
          break;
        }
      }
      rows.push(values);
    }
    if (host) {
      grid(host, rows, truncated);
    }
    return rows;
  }

  // Use the package's order and titles, never assume that slide1 or sheet1 is first.
  async function officeBook(bytes: Uint8Array, slides: boolean) {
    const zip = parts(bytes);
    const folder = slides ? "ppt/" : "xl/";
    const main = slides ? "presentation.xml" : "workbook.xml";
    const doc = await zip.xml(folder + main);
    const rels = await zip.xml(folder + "_rels/" + main + ".rels");
    const targets = new Map<string, string>();
    for (const rel of tags(rels, "Relationship")) {
      if (rel.getAttribute("TargetMode") === "External") {
        continue;
      }
      const target = rel.getAttribute("Target") || "";
      const part = target.startsWith("/") ? target.slice(1) : folder + target;
      if (/^(xl\/worksheets|ppt\/slides)\/[^/]+\.xml$/.test(part) && zip.has(part)) {
        targets.set(rel.getAttribute("Id") || "", part);
      }
    }
    const pages: { file: string; label: string }[] = [];
    for (const item of tags(doc, slides ? "sldId" : "sheet")) {
      if (["hidden", "veryHidden"].includes(item.getAttribute("state") || "")) {
        continue;
      }
      const rel = [...item.attributes].find((a) => a.localName === "id" && a.prefix);
      const file = targets.get(rel?.value || "");
      if (file && file.startsWith(folder)) {
        pages.push({
          file,
          label: item.getAttribute("name") || "第 " + (pages.length + 1) + " 页",
        });
      }
      if (pages.length >= 1000) {
        break;
      }
    }
    if (!pages.length) {
      throw invalid();
    }
    const strings: string[] = [];
    if (!slides && zip.has("xl/sharedStrings.xml")) {
      const shared = await zip.xml("xl/sharedStrings.xml");
      for (const si of tags(shared, "si")) {
        strings.push(runs(si));
      }
    }
    return { zip, doc, pages, strings };
  }

  async function office(
    host: HTMLElement,
    bytes: Uint8Array,
    slides: boolean,
    signal: AbortSignal,
  ) {
    const book = await officeBook(bytes, slides);
    const { zip, pages, strings } = book;
    const bar = node("div"),
      select = node("select"),
      view = node("section");
    bar.className = "pinkie-doc-actions";
    select.setAttribute("aria-label", slides ? "选择幻灯片" : "选择工作表");
    pages.forEach((p) => select.append(node("option", p.label)));
    const prev = control("上一" + (slides ? "页" : "张"), () => change(select.selectedIndex - 1));
    const next = control("下一" + (slides ? "页" : "张"), () => change(select.selectedIndex + 1));
    bar.append(prev, select, next, node("small", slides ? "幻灯片预览" : "工作表数据预览"));
    host.append(bar, view);
    let revision = 0;
    async function change(index: number) {
      const turn = ++revision;
      select.selectedIndex = index;
      prev.disabled = !index;
      next.disabled = index === pages.length - 1;
      view.replaceChildren(node("p", "正在读取…"));
      try {
        const part = await zip.xml(pages[index].file);
        if (turn !== revision || signal?.aborted) {
          return;
        }
        view.replaceChildren();
        if (!slides) {
          return sheet(view, part, strings);
        }
        const face = node("span");
        face.className = "pinkie-cover-page";
        face.dataset.format = "pptx";
        await slideCover(face, book, part, index).catch(() => {});
        if (turn !== revision || signal?.aborted) {
          return;
        }
        const visual = face.classList.contains("is-positioned") || face.querySelector("img");
        const copy = visual ? node("details") : view;
        view.className = visual ? "pinkie-doc-slide has-layout" : "pinkie-doc-slide";
        if (visual) {
          view.append(face);
        }
        for (const p of tags(part, "p")) {
          const text = runs(p);
          if (text.trim()) {
            copy.append(node(copy.childElementCount ? "p" : "h2", text));
          }
          if (copy.childElementCount >= 500) {
            copy.append(node("small", "仅显示前 500 段"));
            break;
          }
        }
        if (visual && copy.childElementCount) {
          copy.prepend(node("summary", "查看本页文字"));
          view.append(copy);
        }
        if (!view.childElementCount) {
          view.append(node("p", "本页没有可预览的文字，请用演示软件查看图片或图表。"));
        }
      } catch {
        if (turn === revision && !signal?.aborted) {
          view.replaceChildren(node("p", "本页读取失败，请用默认应用查看。"));
        }
      }
    }
    select.addEventListener("change", () => change(select.selectedIndex));
    await change(0);
  }

  async function word(root: HTMLElement, bytes: Uint8Array) {
    const doc = await parts(bytes).xml("word/document.xml");
    const body = doc.getElementsByTagNameNS("*", "body")[0];
    if (!body || doc.querySelector("parsererror")) {
      throw invalid();
    }
    const text = (block: Element) =>
      Array.from(block.getElementsByTagNameNS("*", "t"), (t) => t.textContent).join("");
    const children = (parent: Element, tag: string) =>
      Array.from(parent.children).filter((child) => child.localName === tag);
    for (const block of body.children) {
      if (block.localName === "p") {
        const style = block.getElementsByTagNameNS("*", "pStyle")[0]?.getAttribute("w:val");
        const heading = /^(?:Heading|标题)\s*([123])$/i.exec(style || "");
        root.append(node(heading ? "h" + heading[1] : "p", text(block)));
      } else if (block.localName === "tbl") {
        const table = node("table");
        for (const row of children(block, "tr")) {
          const tr = table.insertRow();
          for (const cell of children(row, "tc")) {
            tr.insertCell().textContent = text(cell);
          }
        }
        root.append(table);
      }
    }
    if (!root.textContent?.trim()) {
      throw invalid();
    }
  }

  async function openPdf(bytes: Uint8Array, signal: AbortSignal): Promise<PdfDocument> {
    const asset = (p: string) => window["__pinkieAsset"]?.(p) ?? p;
    await importModule(asset("/laolao-vendor-pdf-compat.js"));
    const api = (await importModule(asset("/laolao-vendor-pdf.mjs"))) as PdfApi;
    signal.throwIfAborted();
    api.GlobalWorkerOptions.workerSrc = asset("/laolao-vendor-pdf-worker.mjs");
    const task = api.getDocument({
      data: bytes,
      isEvalSupported: false,
      cMapPacked: true,
      cMapUrl: "/laolao-vendor-pdf-cmaps/",
      standardFontDataUrl: "/laolao-vendor-pdf-standard-fonts/",
      wasmUrl: "/laolao-vendor-pdf-wasm/",
      maxImageSize: 24000000,
    });
    signal.addEventListener(
      "abort",
      () => {
        void task.destroy().catch(() => {});
      },
      { once: true },
    );
    return task.promise;
  }

  async function pdf(root: HTMLElement, bytes: Uint8Array, title: string, signal: AbortSignal) {
    const doc = await openPdf(bytes, signal);
    if (signal.aborted) {
      return;
    }
    const bar = node("div"),
      prev = node("button", "上一页"),
      next = node("button", "下一页"),
      label = node("span");
    bar.className = "pinkie-doc-pages";
    prev.type = next.type = "button";
    label.setAttribute("aria-live", "polite");
    bar.append(prev, label, next);
    const canvas = node("canvas");
    root.append(bar, canvas);
    let page = 1;
    async function show(number: number) {
      prev.disabled = next.disabled = true;
      label.textContent = "正在打开…";
      try {
        const pdfPage = await doc.getPage(number);
        if (signal.aborted) {
          return;
        }
        const box = pdfPage.getViewport({ scale: 1 });
        const viewport = pdfPage.getViewport({
          scale: Math.min(2, 2600 / Math.max(box.width, box.height)),
        });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await pdfPage.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
        pdfPage.cleanup();
        page = number;
        label.textContent = page + " / " + doc.numPages;
        canvas.setAttribute("aria-label", title + " 第 " + page + " 页");
        root.scrollTop = 0;
      } catch {
        if (!signal.aborted) {
          label.textContent = "本页暂时无法预览";
        }
      } finally {
        prev.disabled = page <= 1;
        next.disabled = page >= doc.numPages;
      }
    }
    prev.addEventListener("click", () => void show(page - 1));
    next.addEventListener("click", () => void show(page + 1));
    await show(1);
  }

  async function render(
    host: HTMLElement,
    ext: string,
    preview: PreviewResult,
    title: string,
    signal = new AbortController().signal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (typeof preview.data !== "string" || preview.data.length > maxEncodedLength) {
      throw invalid();
    }
    const root = node("article");
    root.className = "pinkie-doc-preview";
    root.setAttribute("aria-label", title);
    host.replaceChildren(root);
    if (media.has(ext)) {
      const player = node(["mp3", "m4a", "wav"].includes(ext) ? "audio" : "video");
      // Native byte readers can return the generic binary MIME type. Resolve
      // only known media extensions, without accepting executable or HTML MIME types.
      const genericMediaMime: Record<string, string> = {
        mp3: "audio/mpeg",
        m4a: "audio/mp4",
        wav: "audio/wav",
        mp4: "video/mp4",
        mov: "video/quicktime",
        m4v: "video/mp4",
        webm: "video/webm",
      };
      const mime =
        preview.mime?.toLowerCase() === "application/octet-stream"
          ? genericMediaMime[ext]
          : preview.mime;
      if (
        preview.encoding !== "base64" ||
        typeof preview.data !== "string" ||
        !/^(?:audio|video)\/[a-z0-9.+-]+$/i.test(mime || "")
      ) {
        throw invalid();
      }
      player.controls = true;
      player.preload = "metadata";
      if (player instanceof HTMLVideoElement) {
        player.playsInline = true;
      }
      player.setAttribute("aria-label", title);
      player.addEventListener(
        "error",
        () => {
          if (!signal?.aborted) {
            root.append(node("p", "当前环境无法解码这份媒体，请用默认应用打开。"));
          }
        },
        { once: true },
      );
      player.src = "data:" + mime + ";base64," + preview.data;
      signal?.addEventListener(
        "abort",
        () => {
          player.pause();
          player.removeAttribute("src");
          player.load();
        },
        { once: true },
      );
      root.append(player);
      return;
    }
    if (typeof preview.data !== "string") {
      throw invalid();
    }
    const bytes = preview.encoding === "base64" ? decode(preview.data) : null;
    if (ext === "pdf") {
      return pdf(root, requireBytes(bytes), title, signal);
    }
    if (ext === "docx") {
      return word(root, requireBytes(bytes));
    }
    if (ext === "xlsx" || ext === "pptx") {
      return office(root, requireBytes(bytes), ext === "pptx", signal);
    }
    const source = bytes ? utf8(bytes) : preview.data;
    if (ext === "csv" || ext === "tsv") {
      delimited(root, source.replace(/^\uFEFF/, ""), ext === "csv" ? "," : "\t");
      return;
    }
    if (ext !== "md" && ext !== "markdown") {
      // Keep large IDs, indentation and duplicate JSON fields exactly as written.
      if (source.length > 1000000) {
        root.append(node("small", "仅显示前 100 万个字符"));
      }
      root.append(node("pre", source.slice(0, 1000000)));
      return;
    }
    const markdown = markdownToHtml;
    // Parse in an inert template. Never fetch trackers embedded in documents.
    const template = node("template");
    template.innerHTML = markdown(source);
    for (const image of template.content.querySelectorAll("img")) {
      if (!/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(image.getAttribute("src") || "")) {
        image.replaceWith(image.alt || "图片");
      }
    }
    // Even though the native Markdown formatter escapes input, only expected
    // formatting elements/attributes cross from the inert parser into the DOM.
    const permitted = new Set([
      "H1",
      "H2",
      "H3",
      "H4",
      "H5",
      "H6",
      "P",
      "STRONG",
      "EM",
      "DEL",
      "PRE",
      "CODE",
      "BR",
      "HR",
      "UL",
      "OL",
      "LI",
      "BLOCKQUOTE",
      "TABLE",
      "THEAD",
      "TBODY",
      "TR",
      "TH",
      "TD",
      "A",
      "IMG",
    ]);
    for (const el of Array.from(template.content.querySelectorAll("*"))) {
      if (!permitted.has(el.tagName)) {
        el.replaceWith(el.textContent || "");
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        if (
          !(el.tagName === "IMG" && ["src", "alt"].includes(attr.name)) &&
          !(el.tagName === "A" && attr.name === "href" && /^https?:\/\//i.test(attr.value))
        ) {
          el.removeAttribute(attr.name);
        }
      }
      if (el.tagName === "A") {
        el.setAttribute("rel", "noopener noreferrer");
      }
    }
    root.append(template.content);
  }
  type Cache = Map<string, { expires: number; pending: Promise<PreviewResult> }>;
  // The artifact ID is path-derived, not a gateway identity. Never share bytes
  // across distinct readers; reset even a reused callback on gateway lifecycle.
  let readerCaches = new WeakMap<PreviewRead, Cache>();
  let gatewayEpoch = 0;
  const invalidate = () => {
    readerCaches = new WeakMap();
    gatewayEpoch++;
  };
  for (const event of [
    "pinkie:sidebar-gateway-lost",
    "pinkie:sidebar-gateway-ready",
    "pinkie:gateway-reconnected",
  ]) {
    window.addEventListener(event, invalidate);
  }
  async function readPreview(
    read: PreviewRead,
    id: string,
    v?: PreviewVersion,
    signal?: AbortSignal,
  ): Promise<PreviewResult> {
    if (signal?.aborted) {
      return { ok: false, error: "预览已取消" };
    }
    const epoch = gatewayEpoch;
    const previewCache = readerCaches.get(read) || new Map();
    readerCaches.set(read, previewCache);
    const assertCurrent = () => {
      signal?.throwIfAborted();
      if (epoch !== gatewayEpoch) {
        throw new Error("连接已变化，请重新打开");
      }
    };
    const cacheKey = id + "@" + (v || "latest");
    let entry = previewCache.get(cacheKey);
    if (!entry || entry.expires < Date.now()) {
      // A rapid previous/next sequence shares the first read. Cache small
      // results only; stale errors expire so a reconnect can recover.
      entry = {
        expires: Infinity,
        pending: Promise.resolve()
          .then(() => read(v ? { v } : {}))
          .catch((error) => ({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })),
      };
      if (v) {
        previewCache.set(cacheKey, entry);
      }
      if (previewCache.size > 48) {
        const oldest = previewCache.keys().next().value;
        if (oldest !== undefined) {
          previewCache.delete(oldest);
        }
      }
    }
    try {
      assertCurrent();
      const first = await entry.pending;
      assertCurrent();
      if (typeof first.data === "string" && first.data.length > maxEncodedLength) {
        throw invalid();
      }
      if (v != null && first.ok && first.v != null && String(first.v) !== String(v)) {
        throw new Error("文件已变化，请重新打开");
      }
      if (!first.ok && entry.expires === Infinity) {
        entry.expires = Date.now() + 3000;
      }
      if (first.next || (first.size ?? 0) > 256 * 1024) {
        previewCache.delete(cacheKey);
      }
      if (!first.next) {
        return first;
      }
      // The service splits on a multiple of 3 bytes (no intermediate base64 padding).
      if (
        !first.ok ||
        first.v == null ||
        !first.data ||
        !Number.isSafeInteger(first.next) ||
        first.next <= 0 ||
        (first.size ?? 0) > maxPreviewBytes
      ) {
        throw invalid();
      }
      const chunks = [first.data];
      let total = first.data.length;
      let offset: number | undefined = first.next;
      while (offset) {
        assertCurrent();
        const part = await read({ v: first.v, offset });
        assertCurrent();
        total += part.data?.length || 0;
        if (
          !part.ok ||
          total > maxEncodedLength ||
          chunks.length > 1024 ||
          part.v !== first.v ||
          part.size !== first.size ||
          !part.data ||
          (part.next &&
            (!Number.isSafeInteger(part.next) ||
              part.next <= offset ||
              part.next > (first.size ?? maxPreviewBytes)))
        ) {
          throw new Error("文件已变化，请重新打开");
        }
        chunks.push(part.data);
        offset = part.next;
      }
      return { ...first, data: chunks.join("") };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // Chat covers are inert, bounded excerpts of the recorded version. Never resolve
  // arbitrary paths from messages, execute markup or trust a stale Office thumbnail.
  async function pdfCover(face: HTMLElement, bytes: Uint8Array, signal: AbortSignal) {
    const doc = await openPdf(bytes, signal);
    if (signal.aborted) {
      throw invalid();
    }
    const page = await doc.getPage(1);
    const box = page.getViewport({ scale: 1 });
    const scale = Math.min(1080 / box.width, 1800 / box.height);
    if (!(scale > 0 && Number.isFinite(scale))) {
      throw invalid();
    }
    const viewport = page.getViewport({ scale });
    const canvas = node("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const task = page.render({ canvasContext: canvas.getContext("2d")!, viewport });
    try {
      await task.promise;
    } finally {
      page.cleanup();
    }
    face.append(canvas);
    if (box.width / box.height < 1.4) {
      face.classList.add("is-portrait");
    } else {
      face.style.aspectRatio = String(Math.min(2.5, box.width / box.height));
    }
    return doc.numPages + " 页";
  }

  function coverGrid(face: HTMLElement, rows: Row[]) {
    const width = Math.min(6, Math.max(0, ...rows.map((row) => row.length)));
    if (!width) {
      throw invalid();
    }
    const coverTable = node("span");
    coverTable.className = "pinkie-cover-grid";
    coverTable.style.gridTemplateColumns = "repeat(" + width + ", minmax(0,1fr))";
    for (const [i, row] of rows.slice(0, 7).entries()) {
      for (let col = 0; col < width; col++) {
        coverTable.append(node(i ? "span" : "b", (row[col] || "").slice(0, 100)));
      }
    }
    face.append(coverTable);
  }

  // Only local raster images referenced by the first page/slide are eligible.
  // Check dimensions before decoding an untrusted image, including small ZIPs.
  function rasterSize(data: Uint8Array): [number, number, string] {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.byteLength < 24) {
      throw invalid();
    }
    if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
      return [view.getUint32(16), view.getUint32(20), "png"];
    }
    if (view.getUint16(0) !== 0xffd8) {
      throw invalid();
    }
    for (let i = 2; i + 9 < data.length && data[i] === 0xff; ) {
      const tag = data[i + 1],
        size = view.getUint16(i + 2);
      if (size < 2 || tag === 0xda) {
        break;
      }
      if ([0xc0, 0xc1, 0xc2].includes(tag)) {
        return [view.getUint16(i + 7), view.getUint16(i + 5), "jpeg"];
      }
      i += size + 2;
    }
    throw invalid();
  }

  async function coverImage(
    zip: ReturnType<typeof parts>,
    file: string,
    block: Document | Element,
  ) {
    const blip = tags(block, "blip")[0];
    const id = blip && [...blip.attributes].find((a) => a.localName === "embed")?.value;
    if (!id) {
      return;
    }
    const relFile = file.replace(/([^/]+)$/, "_rels/$1.rels");
    if (!zip.has(relFile)) {
      return;
    }
    const rels = await zip.xml(relFile);
    const rel = [...tags(rels, "Relationship")].find((el) => el.getAttribute("Id") === id);
    if (!rel || rel.getAttribute("TargetMode") === "External") {
      return;
    }
    const path = (rel.getAttribute("Target") || "").replace(/^(?:\.\.\/|\/(?:ppt|word)\/)/, "");
    if (!/^media\/[\w .-]+\.(?:png|jpe?g)$/i.test(path)) {
      return;
    }
    const data = await zip.read(file.split("/")[0] + "/" + path, 4 * 1024 * 1024);
    const [w, h, type] = rasterSize(data);
    if (!w || !h || w * h > 12000000 || Math.max(w, h) > 12000) {
      return;
    }
    const img = node("img");
    img.alt = "";
    const url = URL.createObjectURL(new Blob([Uint8Array.from(data)], { type: "image/" + type }));
    try {
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function wordCover(face: HTMLElement, bytes: Uint8Array) {
    const zip = parts(bytes),
      file = "word/document.xml";
    const body = tags(await zip.xml(file), "body")[0];
    if (!body) {
      throw invalid();
    }
    let imageTried = false,
      blocks = 0;
    for (const block of body.children) {
      if (++blocks > 60 || face.childElementCount >= 9) {
        break;
      }
      if (face.childElementCount && tags(block, "pageBreakBefore").length) {
        break;
      }
      if (block.localName === "tbl") {
        const rows = Array.from(tags(block, "tr"))
          .slice(0, 5)
          .map((row) => Array.from(tags(row, "tc")).slice(0, 6).map(runs));
        if (rows.length && rows[0].length) {
          coverGrid(face, rows);
        }
      } else if (block.localName === "p") {
        let text = "",
          end = false;
        for (const part of block.querySelectorAll("t, br, lastRenderedPageBreak")) {
          if (
            part.localName === "lastRenderedPageBreak" ||
            part.getAttribute("w:type") === "page"
          ) {
            end = true;
            break;
          }
          if (text.length < 360) {
            text += (part.textContent || "").slice(0, 360);
          }
        }
        if (!imageTried && !end && tags(block, "blip").length) {
          imageTried = true;
          const img = await coverImage(zip, file, block).catch(() => null);
          if (img) {
            face.append(img);
          }
        }
        const style = tags(block, "pStyle")[0]?.getAttribute("w:val") || "";
        if (text.trim()) {
          face.append(node(/^(title|heading|标题)/i.test(style) ? "b" : "span", text.trim()));
        }
        if (end) {
          break;
        }
      }
    }
    if (!face.childElementCount) {
      throw invalid();
    }
    // app.xml often contains the template's page count, not the edited document's.
    return "正文预览";
  }

  // Preserve explicit slide geometry when available. Theme placeholders with
  // inherited positions use the readable title/subtitle fallback below.
  function positionSlide(
    face: HTMLElement,
    book: Awaited<ReturnType<typeof officeBook>>,
    slide: Document,
    image: HTMLImageElement | null,
    color: (el?: Element) => string,
  ) {
    const size = tags(book.doc, "sldSz")[0];
    const width = Number(size?.getAttribute("cx")),
      height = Number(size?.getAttribute("cy"));
    if (!(width > 0 && height > 0 && width / height >= 1 && width / height <= 3)) {
      return false;
    }
    face.style.aspectRatio = String(width / height);
    const tree = tags(slide, "spTree")[0];
    if (!tree || tree.childElementCount > 60) {
      return false;
    }
    const layers = document.createDocumentFragment();
    let rendered = false;
    for (const shape of tree.children) {
      const pic = shape.localName === "pic";
      if (!pic && shape.localName !== "sp") {
        continue;
      }
      const props = tags(shape, "spPr")[0];
      const xfrm = props && tags(props, "xfrm")[0];
      if (!xfrm) {
        return false;
      }
      const off = tags(xfrm, "off")[0],
        ext = tags(xfrm, "ext")[0];
      if (!off || !ext) {
        return false;
      }
      const x = Number(off.getAttribute("x")),
        y = Number(off.getAttribute("y"));
      const w = Number(ext.getAttribute("cx")),
        h = Number(ext.getAttribute("cy"));
      if (
        !(
          w > 0 &&
          h > 0 &&
          w <= 4 * width &&
          h <= 4 * height &&
          Math.abs(x) <= 4 * width &&
          Math.abs(y) <= 4 * height
        )
      ) {
        return false;
      }
      const layer = node("span");
      Object.assign(layer.style, {
        left: (x / width) * 100 + "%",
        top: (y / height) * 100 + "%",
        width: (w / width) * 100 + "%",
        height: (h / height) * 100 + "%",
      });
      if (pic) {
        if (!image || tags(shape, "blip")[0] !== tags(slide, "blip")[0]) {
          continue;
        }
        layer.append(image);
        rendered = true;
      } else {
        const fill = [...props.children].find((el) => el.localName === "solidFill");
        if (fill) {
          layer.style.backgroundColor = color(fill);
        }
        if (tags(props, "prstGeom")[0]?.getAttribute("prst") === "ellipse") {
          layer.style.borderRadius = "50%";
        }
        const anchor = tags(shape, "bodyPr")[0]?.getAttribute("anchor");
        layer.style.justifyContent = anchor === "ctr" ? "center" : anchor === "b" ? "end" : "start";
        for (const p of tags(shape, "p")) {
          const text = runs(p).trim().slice(0, 300);
          if (!text) {
            continue;
          }
          const line = node("span", text),
            font = tags(p, "rPr")[0] || tags(p, "defRPr")[0];
          const pts = Number(font?.getAttribute("sz")) / 100 || 18;
          const align = tags(p, "pPr")[0]?.getAttribute("algn");
          line.style.textAlign = align === "ctr" ? "center" : align === "r" ? "right" : "left";
          line.style.fontSize = Math.min(20, (pts * 12700 * 100) / width) + "cqw";
          if (font?.getAttribute("b") === "1") {
            line.style.fontWeight = "bold";
          }
          line.style.color = color(p);
          layer.append(line);
          rendered = true;
          if (layer.childElementCount >= 8) {
            break;
          }
        }
      }
      layers.append(layer);
    }
    if (!rendered) {
      return false;
    }
    face.classList.add("is-positioned");
    face.append(layers);
    return true;
  }

  async function slideCover(
    face: HTMLElement,
    book: Awaited<ReturnType<typeof officeBook>>,
    slide: Document,
    index = 0,
  ) {
    const color = (el?: Element) => {
      const hex = (el && tags(el, "srgbClr")[0]?.getAttribute("val")) || "";
      return /^[a-f0-9]{6}$/i.test(hex) ? "#" + hex : "";
    };
    const bg = color(tags(slide, "bg")[0]);
    if (bg) {
      face.style.background = bg;
      const [r, g, b] = (bg.slice(1).match(/../g) || []).map((n) => Number.parseInt(n, 16));
      if ((r * 3 + g * 6 + b) / 10 < 140) {
        face.style.color = "#fff";
      }
    }
    const image = await coverImage(book.zip, book.pages[index].file, slide).catch(() => null);
    const label = book.pages.length + " 张幻灯片";
    if (positionSlide(face, book, slide, image ?? null, color)) {
      return label;
    }
    const copy = node("span");
    for (const p of tags(slide, "p")) {
      const text = runs(p).trim().slice(0, 160);
      if (text) {
        const line = node(copy.childElementCount ? "span" : "b", text);
        if (bg && color(p)) {
          line.style.color = color(p);
        }
        copy.append(line);
      }
      if (copy.childElementCount >= 5) {
        break;
      }
    }
    if (copy.childElementCount) {
      face.append(copy);
    }
    if (image) {
      face.append(image);
    }
    if (!face.childElementCount) {
      throw invalid();
    }
    return label;
  }

  async function drawCover(
    face: HTMLElement,
    ext: string,
    preview: PreviewResult,
    signal: AbortSignal,
  ) {
    if (typeof preview.data !== "string") {
      throw invalid();
    }
    const bytes = preview.encoding === "base64" ? decode(preview.data) : null;
    if (ext === "pdf") {
      return pdfCover(face, requireBytes(bytes), signal);
    }
    if (ext === "docx") {
      return wordCover(face, requireBytes(bytes));
    }
    if (ext === "xlsx" || ext === "pptx") {
      const book = await officeBook(requireBytes(bytes), ext === "pptx");
      const first = await book.zip.xml(book.pages[0].file);
      if (ext === "pptx") {
        return slideCover(face, book, first);
      }
      coverGrid(face, sheet(null, first, book.strings, 7));
      return book.pages.length + " 张工作表";
    }
    const source = (bytes ? utf8(bytes) : preview.data).slice(0, 16384).replace(/^\uFEFF/, "");
    if (!source.trim()) {
      throw invalid();
    }
    if (ext === "tsv" || ext === "csv") {
      coverGrid(face, delimited(null, source, ext === "csv" ? "," : "\t", 7));
      return "表格预览";
    }
    if (ext === "md" || ext === "markdown") {
      for (const line of source
        .split(/\r?\n/)
        .filter((s) => s.trim())
        .slice(0, 9)) {
        const text = line
          .slice(0, 320)
          .replace(/^#{1,6}\s+/, "")
          .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
          .replaceAll("**", "");
        face.append(node(line.startsWith("#") ? "b" : "span", text));
      }
    } else {
      face.append(node("span", source.slice(0, 1400)));
    }
    return "内容预览";
  }

  // Keep automatic reads bounded even when reopening a long conversation.
  // Scrolling only checks queued placeholders; no extra subtree observer.
  const pendingCovers = new Map<HTMLButtonElement, () => Promise<void>>();
  const mountedCovers = new WeakMap<HTMLElement, CoverState>();
  let busy = 0,
    frame = 0;
  function scheduleCovers() {
    if (frame || busy >= 2) {
      return;
    }
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      for (const [stage, run] of pendingCovers) {
        if (!stage.isConnected) {
          pendingCovers.delete(stage);
          continue;
        }
        const box = stage.getBoundingClientRect();
        if (!box.width || box.bottom < -360 || box.top > window.innerHeight + 360) {
          continue;
        }
        pendingCovers.delete(stage);
        busy++;
        void run().finally(() => {
          busy--;
          scheduleCovers();
        });
        if (busy >= 2) {
          break;
        }
      }
      if (!pendingCovers.size) {
        document.removeEventListener("scroll", scheduleCovers, true);
        window.removeEventListener("resize", scheduleCovers);
      }
    });
  }

  function mountDocument(
    card: HTMLElement,
    item: PreviewItem,
    version: VersionRecord,
    open: () => unknown,
    read: ReadRecord,
  ) {
    const ext = extensionOf(item.path);
    // 链接样式的文件不在聊天里铺封面和内容。
    const eligible =
      !card.classList.contains("pinkie-link-file") &&
      documents.has(ext) &&
      !sourceOnly.has(ext) &&
      (version.size ?? 0) > 0 &&
      (version.size ?? 0) <= 20 * 1024 * 1024;
    const key = item.id + "@" + version.v;
    const prior = mountedCovers.get(card);
    if (eligible && prior?.key === key && (prior.failed || card.contains(prior.stage))) {
      if (pendingCovers.has(prior.stage)) {
        scheduleCovers();
      }
      return;
    }
    // Native cards can survive a version change, including one to a file
    // that cannot be previewed. Never leave its old clickable cover behind.
    if (prior) {
      pendingCovers.delete(prior.stage);
      prior.controller?.abort();
      prior.stage.remove();
      prior.detail.remove();
      mountedCovers.delete(card);
    }
    if (!eligible) {
      return;
    }
    const detail = node("span");
    const stage = control("", (event) => {
      event.preventDefault();
      event.stopPropagation();
      open();
    });
    const state: CoverState = { key, stage, detail };
    mountedCovers.set(card, state);
    stage.className = "pinkie-cover";
    stage.setAttribute("aria-label", "预览文件：" + item.title);
    const face = node("span");
    face.className = "pinkie-cover-page";
    face.dataset.format = ext;
    face.setAttribute("aria-hidden", "true");
    stage.setAttribute("aria-busy", "true");
    stage.append(face);
    card.prepend(stage);
    pendingCovers.set(stage, async () => {
      const controller = new AbortController();
      state.controller = controller;
      try {
        const preview = await read(item.id, version.v, controller.signal);
        if (!stage.isConnected || !preview?.data || String(preview.v) !== String(version.v)) {
          throw invalid();
        }
        const label = await drawCover(face, ext, preview, controller.signal);
        if (!stage.isConnected) {
          return;
        }
        stage.removeAttribute("aria-busy");
        detail.textContent = " · " + label;
        card.querySelector(".pinkie-file-card__meta,.laolao-delivery-card__meta")?.append(detail);
      } catch {
        // Keep the file actions available even for encrypted or malformed files.
        state.failed = true;
        stage.remove();
      } finally {
        controller.abort(); // release PDF worker and page caches, not the painted pixels
        state.controller = null;
      }
    });
    document.addEventListener("scroll", scheduleCovers, { capture: true, passive: true });
    window.addEventListener("resize", scheduleCovers);
    scheduleCovers();
  }

  // Native delivery cards already have actions. Only augment an exact match
  // to a recorded delivery, without asking the bridge to open a local path.
  function mountExisting(
    reply: Element,
    entries: Map<string, { item: PreviewItem; version: VersionRecord }>,
    openViewer: (id: string, options: { v: PreviewVersion }) => unknown,
    read: ReadRecord,
  ) {
    for (const [id, { item, version }] of entries) {
      const card = Array.from(
        reply.querySelectorAll<HTMLElement>(".laolao-delivery-card[data-laolao-material-path]"),
      ).find((candidate) => candidate.getAttribute("data-laolao-material-path") === item.path);
      if (!card) {
        continue;
      }
      // 图片成品也在卡里给缩略图，不留一块空白。
      mountCard(card, item, version, () => openViewer(id, { v: version.v }), read);
      entries.delete(id);
    }
    markCarded(reply, entries);
  }

  const sameFile = (value: string | undefined) => {
    const path = (value ?? "")
      .replace(/^file:\/\/(localhost)?(\/(?=[a-z]:))?/i, "")
      .replace(/\\/g, "/");
    return /^[a-z]:\//i.test(path) ? path.toLowerCase() : path;
  };

  // 剩下的文件会在回复下面另起预览卡：这一轮气泡里同一个文件的附件做个记号，
  // 样式只在卡片行还在时藏它，一个文件只画一次。
  function markCarded(reply: Element, entries: Map<string, { item: PreviewItem }>) {
    const paths = new Set([...entries.values()].map(({ item }) => sameFile(item.path)));
    for (
      let group: Element | null = reply;
      group instanceof Element && !group.classList.contains("user");
      group = group.previousElementSibling
    ) {
      for (const attachment of group.querySelectorAll<HTMLElement>("[data-pk-attachment-path]")) {
        attachment.toggleAttribute(
          "data-pk-carded",
          paths.has(sameFile(attachment.dataset["pkAttachmentPath"])),
        );
      }
    }
  }

  function safeImageSource(preview: PreviewResult): string | null {
    const mime = preview.mime?.toLowerCase() || "";
    if (!preview.data || preview.data.length > maxEncodedLength) {
      return null;
    }
    if (mime === "image/svg+xml") {
      const raw = preview.encoding === "base64" ? utf8(decode(preview.data)) : preview.data;
      if (raw.length > 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(raw)) {
        return null;
      }
      const xml = new DOMParser().parseFromString(raw, "image/svg+xml");
      if (
        xml.querySelector("parsererror") ||
        xml.documentElement.localName !== "svg" ||
        xml.documentElement.namespaceURI !== "http://www.w3.org/2000/svg"
      ) {
        return null;
      }
      // SVG is displayed only in an image context. Also discard active/foreign
      // elements and URL-bearing attributes so there is no embedded remote fetch.
      for (const el of xml.querySelectorAll(
        "script,foreignObject,style,iframe,image,use,a,animate,animateMotion,animateTransform,set",
      )) {
        if (
          el.localName === "use" &&
          /^#[a-z0-9_.:-]+$/i.test(el.getAttribute("href") || el.getAttribute("xlink:href") || "")
        ) {
          continue;
        }
        el.remove();
      }
      for (const el of [xml.documentElement, ...xml.documentElement.querySelectorAll("*")]) {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.localName.toLowerCase();
          const value = attr.value.trim();
          if (
            name.startsWith("on") ||
            name === "style" ||
            (name === "href" && !/^#[a-z0-9_.:-]+$/i.test(value)) ||
            (/url\s*\(/i.test(value) && !/^url\(#[a-z0-9_.:-]+\)$/i.test(value)) ||
            name === "src"
          ) {
            el.removeAttributeNode(attr);
          }
        }
      }
      return (
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(new XMLSerializer().serializeToString(xml.documentElement))
      );
    }
    if (
      !/^image\/(?:png|jpeg|jpg|gif|webp|bmp|avif|x-icon|tiff)$/i.test(mime) ||
      preview.encoding !== "base64" ||
      !/^[a-z0-9+/=]+$/i.test(preview.data)
    ) {
      return null;
    }
    return "data:" + mime + ";base64," + preview.data;
  }

  const mountedImages = new WeakMap<
    HTMLElement,
    { key: string; stage: HTMLButtonElement; controller: AbortController }
  >();
  function mountCard(
    card: HTMLElement,
    item: PreviewItem,
    version: VersionRecord,
    open: () => unknown,
    read: ReadRecord,
  ) {
    const key = item.id + "@" + version.v;
    const imageEligible =
      item.kind === "image" && (version.size ?? 0) > 0 && (version.size ?? 0) <= 20 * 1024 * 1024;
    const priorImage = mountedImages.get(card);
    if (priorImage && imageEligible && key === priorImage.key && card.contains(priorImage.stage)) {
      return;
    }
    if (priorImage) {
      priorImage.controller.abort();
      priorImage.stage.remove();
      mountedImages.delete(card);
      card.classList.remove("pinkie-output-image");
    }
    if (item.kind !== "image") {
      mountDocument(card, item, version, open, read);
      return;
    }
    const priorDoc = mountedCovers.get(card);
    if (priorDoc) {
      pendingCovers.delete(priorDoc.stage);
      priorDoc.controller?.abort();
      priorDoc.stage.remove();
      priorDoc.detail.remove();
      mountedCovers.delete(card);
    }
    if (!imageEligible) {
      return;
    }
    card.classList.add("pinkie-output-image");
    const stage = node("button");
    stage.type = "button";
    stage.setAttribute("aria-label", "查看大图：" + item.title);
    stage.className = "pinkie-output-stage";
    stage.addEventListener("click", () => void open());
    const img = node("img");
    img.alt = item.title;
    img.decoding = "async";
    img.addEventListener("error", () => stage.remove(), { once: true });
    stage.append(img);
    card.prepend(stage);
    const controller = new AbortController();
    mountedImages.set(card, { key, stage, controller });
    const load = async () => {
      const result = await read(item.id, version.v, controller.signal).catch(
        () => ({}) as PreviewResult,
      );
      if (!stage.isConnected || controller.signal.aborted) {
        return;
      }
      if (
        String(result.v) !== String(version.v) ||
        !result.data ||
        result.data.length > maxEncodedLength ||
        !/^image\/[a-z0-9.+-]+$/i.test(result.mime || "")
      ) {
        stage.remove();
        return;
      }
      try {
        const source = safeImageSource(result);
        if (!source) {
          stage.remove();
          return;
        }
        img.src = source;
      } catch {
        stage.remove();
      }
    };
    window.requestAnimationFrame(() => {
      if (stage.isConnected) {
        void load();
      }
    });
  }

  function findTurn(groups: Element[], item: { path: string }) {
    // A visible, exact path can tie an older/virtualized reply to a file
    // even when the corresponding user timestamp isn't in the DOM.
    const paths = new Set([item.path, item.path.replace(/\\/g, "/")]);
    const reply = groups.findLast(
      (group) =>
        group.classList.contains("assistant") &&
        !group.querySelector(".streaming") &&
        [...group.querySelectorAll("a[href],code,[data-laolao-material-path]")].some((n) =>
          paths.has(
            n.getAttribute("data-laolao-material-path") ||
              n.getAttribute("href") ||
              n.textContent?.trim() ||
              "",
          ),
        ),
    );
    return reply ? { reply } : null;
  }

  const extensionOf = (value: string) => {
    const match = String(value || "")
      .trim()
      .match(/\.([a-z0-9]+)(?:[?#].*)?$/i);
    return match ? match[1].toLowerCase() : "";
  };

  const media = new Set("mp4 mov m4v webm mp3 m4a wav".split(" "));
  const documents = new Set(
    (
      "md markdown docx pdf xlsx pptx csv tsv txt text log json yaml yml xml toml ini conf " +
      "swift py js mjs cjs ts tsx jsx css scss sh bash zsh c h cpp hpp rs go java kt rb php sql diff patch plist"
    ).split(" "),
  );
  // 代码和配置文件点开能看全文，但不把源码画成封面摊在聊天里。
  const sourceOnly = new Set(
    (
      "swift py js mjs cjs ts tsx jsx css scss sh bash zsh c h cpp hpp rs go java kt rb php sql " +
      "diff patch plist json yaml yml xml toml ini conf log"
    ).split(" "),
  );
  const isDocument = (path: string) =>
    documents.has(extensionOf(path)) || media.has(extensionOf(path));
  function fromNative(
    body: HTMLElement,
    target: PreviewTarget,
    source: string,
    signal?: AbortSignal,
  ) {
    const encoded = /^data:[^,]+;base64,/i.exec(source);
    if (!encoded) {
      throw new Error("预览数据不完整");
    }
    return render(
      body,
      extensionOf(target.path),
      {
        encoding: "base64",
        mime: source.slice(5, source.indexOf(";")),
        data: source.slice(encoded[0].length),
      },
      target.name,
      signal,
    );
  }

  function bindTitle(name: HTMLElement, target: PreviewTarget, open: () => unknown) {
    if (target.kind === "external" || (!target.kind && !isDocument(target.path))) {
      return;
    }
    name.tabIndex = 0;
    name.setAttribute("role", "button");
    // Rebinding a reused native title must replace the prior handler, not stack it.
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    name.onclick = open;
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    name.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        name.click();
      }
    };
  }

  // A preview is not consent to run a delivered script. Restrict shell handoff
  // to ordinary document/media types, even in the failed-preview path.
  const canOpen = (path: string) =>
    /\.(?:pdf|docx|xlsx|pptx|csv|tsv|txt|md|markdown|json|log|html?|png|jpe?g|gif|webp|svg|bmp|avif|mp[34]|mov|m4[av]|wav|webm|doc|xls|ppt|wps|dps|et|rtf|od[pts]|epub|ofd|ico|heic|heif|tiff?|psd|mkv|avi|flac|ogg|aac|zip|7z|rar|tar|gz|tgz|stl|obj|glb|dwg|ai|sketch|xmind|ttf|otf|woff2?|eml|msg|ics|vcf|srt|vtt)$/i.test(
      path,
    );
  function offerDefault(body: HTMLElement, target: PreviewTarget, open: () => unknown) {
    if (!isDocument(target.path) || !canOpen(target.path)) {
      return;
    }
    const button = node("button", "用默认应用打开");
    button.type = "button";
    button.className = "laolao-material-menu__item";
    button.addEventListener("click", () => void open());
    body.append(button);
  }

  return Object.freeze({
    render,
    fromNative,
    isDocument,
    canOpen,
    bindTitle,
    offerDefault,
    mountCard,
    mountExisting,
    readPreview,
    findTurn,
  });
}
export type OutputPreviewApi = ReturnType<typeof createOutputPreview>;
export function installOutputPreview(
  win: PreviewWindow = window as PreviewWindow,
): OutputPreviewApi | null {
  const host = win.Pinkie ?? (win.Pinkie = {});
  if (host.outputPreview) {
    return null;
  }
  const api = createOutputPreview(win);
  host.outputPreview = api;
  return api;
}
