/**
 * 工作台笔记本视图（.ipynb）
 *
 * 目标：让 .ipynb 在工作台里「看得懂、改得动、跑得了」。
 * 不做的事：不引入 JupyterLab 外壳，不做文件树/终端/主题镜像。
 *
 * 依赖边界：
 * - 执行交给本地 nb 服务（load/run/restart），内核在服务端持久化，
 *   所以 cell 之间共享内存变量 —— 这是 notebook 区别于跑脚本的核心。
 * - 本文件只负责渲染与交互，不直接接触 ipykernel。
 *
 * 外部依赖（网关 RPC、DOM 元素创建、变更通知）全部通过构造参数注入，
 * 模块本身不读写任何全局对象，加载时也不执行任何副作用。
 */

export type NbCellType = "code" | "markdown";

export interface NbStreamOutput {
  output_type: "stream";
  name?: "stdout" | "stderr";
  text?: string | string[];
}

export interface NbErrorOutput {
  output_type: "error";
  ename?: string;
  evalue?: string;
  traceback?: string[];
}

export interface NbMimeBundle {
  "text/plain"?: string | string[];
  "text/html"?: string | string[];
  "image/png"?: string;
  "image/svg+xml"?: string | string[];
  [mime: string]: string | string[] | undefined;
}

export interface NbResultOutput {
  output_type: "execute_result" | "display_data";
  data?: NbMimeBundle;
}

export type NbOutput = NbStreamOutput | NbErrorOutput | NbResultOutput;

export interface NbCell {
  cellType: NbCellType;
  source: string;
  outputs?: NbOutput[];
  executionCount?: number | null;
}

export interface NbLoadPayload {
  path: string;
  cells: NbCell[];
}

export interface NbRunResult {
  outputs?: NbOutput[];
  executionCount?: number | null;
  elapsedMs: number;
  saved?: boolean;
  truncated?: boolean;
}

interface NbRpcEnvelope {
  ok?: boolean;
  error?: string;
}

/** 网关 RPC 适配器：调用方负责把 `pinkie.nb.<action>` 路由到同源网关。 */
export interface NotebookGateway {
  rpc(
    method: string,
    body: unknown,
    timeoutMs: number,
  ): Promise<Record<string, unknown> | undefined>;
}

/** DOM 创建适配器：notebook 视图只需要按标签名构造元素。 */
export interface NotebookDom {
  createElement<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K];
}

/** 单元格内容或脏标记发生变化时的通知负载。 */
export interface NotebookChangeEvent {
  path: string;
  dirty: boolean;
}

export interface NotebookDeps {
  gateway: NotebookGateway;
  dom: NotebookDom;
  onChange?: (event: NotebookChangeEvent) => void;
}

export interface NotebookState {
  cells: NbCell[];
  path: string;
  dirty: boolean;
}

export interface NotebookViewApi {
  runCell(index: number, cellNode: HTMLElement): Promise<void>;
  getState(): NotebookState;
}

export interface NotebookView {
  node: HTMLElement;
  api: NotebookViewApi;
}

const DEFAULT_TIMEOUT_MS = 300_000;

function el<K extends keyof HTMLElementTagNameMap>(
  dom: NotebookDom,
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = dom.createElement(tag);
  if (cls) {
    node.className = cls;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || String(error);
  }
  return String(error);
}

/** 把 nbformat 的 outputs 渲染成 DOM。 */
function renderOutputs(dom: NotebookDom, outputs: NbOutput[] | undefined): HTMLElement {
  const box = el(dom, "div", "pk-nb-outputs");
  if (!outputs || !outputs.length) {
    return box;
  }

  for (const output of outputs) {
    const type = output.output_type;

    if (type === "stream") {
      const pre = el(dom, "pre", "pk-nb-stream" + (output.name === "stderr" ? " is-stderr" : ""));
      pre.textContent = Array.isArray(output.text)
        ? output.text.join("")
        : String(output.text || "");
      box.append(pre);
      continue;
    }

    if (type === "error") {
      const pre = el(dom, "pre", "pk-nb-error");
      const trace = Array.isArray(output.traceback) ? output.traceback.join("\n") : "";
      // 去掉 ANSI 颜色转义，工作台里不需要终端控制码
      const clean = (trace || `${output.ename}: ${output.evalue}`).replace(/\[[0-9;]*m/g, "");
      pre.textContent = clean;
      box.append(pre);
      continue;
    }

    // execute_result / display_data
    const data = output.data || {};
    if (data["image/png"]) {
      const img = el(dom, "img", "pk-nb-image");
      img.src = "data:image/png;base64," + data["image/png"];
      img.alt = "输出图片";
      box.append(img);
    } else if (data["image/svg+xml"]) {
      const wrap = el(dom, "div", "pk-nb-svg");
      const img = el(dom, "img", "pk-nb-svg-img");
      const svg = data["image/svg+xml"];
      img.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(Array.isArray(svg) ? svg.join("") : String(svg));
      img.alt = "输出图片";
      wrap.append(img);
      // 放进 <img>：别人给的 .ipynb 里 SVG 带的 <script>、onload、外链都不会执行
      box.append(wrap);
    }

    const plain = data["text/plain"];
    if (plain) {
      const pre = el(dom, "pre", "pk-nb-result");
      pre.textContent = Array.isArray(plain) ? plain.join("") : String(plain);
      box.append(pre);
    }

    if (data["text/html"] && !data["image/png"]) {
      const details = el(dom, "details", "pk-nb-html");
      details.append(el(dom, "summary", "", "HTML 输出"));
      const frame = el(dom, "iframe", "pk-nb-html-frame");
      frame.setAttribute("sandbox", "");
      frame.srcdoc = String(data["text/html"]);
      details.append(frame);
      box.append(details);
    }
  }

  return box;
}

/**
 * Notebook 视图控制器。所有外部依赖通过构造参数注入；
 * 每个实例持有自己的 cell/busy 状态，互不影响。
 */
export class NotebookWorkbench {
  private readonly gateway: NotebookGateway;
  private readonly dom: NotebookDom;
  private readonly onChange?: (event: NotebookChangeEvent) => void;
  private readonly state: NotebookState = { cells: [], path: "", dirty: false };
  private readonly busy = new Set<number>();

  constructor(deps: NotebookDeps) {
    this.gateway = deps.gateway;
    this.dom = deps.dom;
    this.onChange = deps.onChange;
  }

  private async call<T>(action: string, body: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const method = `pinkie.nb.${action}`;
    const payload = await this.gateway.rpc(method, body, timeoutMs);
    if (!payload) {
      throw new Error("内核没有返回结果");
    }
    const envelope = payload as Record<string, unknown> & NbRpcEnvelope;
    if (envelope.ok === false) {
      throw new Error(envelope.error || "内核执行失败");
    }
    return payload as T;
  }

  private emitChange(): void {
    this.onChange?.({ path: this.state.path, dirty: this.state.dirty });
  }

  private renderCell(cell: NbCell, index: number, total: number): HTMLElement {
    const dom = this.dom;
    const wrap = el(dom, "section", "pk-nb-cell" + (cell.cellType === "markdown" ? " is-md" : ""));

    const gutter = el(dom, "div", "pk-nb-gutter");
    const runBtn = el(dom, "button", "pk-nb-run", "▶");
    runBtn.type = "button";
    runBtn.title =
      cell.cellType === "code" ? "运行本单元（⌘/Ctrl+Enter）" : "Markdown 单元不需要执行";
    runBtn.disabled = cell.cellType !== "code";
    runBtn.addEventListener("click", () => void this.runCell(index, wrap));

    const count = el(
      dom,
      "span",
      "pk-nb-count",
      cell.executionCount ? String(cell.executionCount) : "",
    );
    gutter.append(runBtn, count);

    const body = el(dom, "div", "pk-nb-body");
    const input = el(dom, "textarea", "pk-nb-input");
    input.value = cell.source || "";
    input.rows = Math.min(20, Math.max(2, (cell.source || "").split("\n").length));
    input.spellcheck = false;
    input.addEventListener("input", () => {
      this.state.cells[index].source = input.value;
      this.state.dirty = true;
      input.rows = Math.min(20, Math.max(2, input.value.split("\n").length));
      this.emitChange();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && cell.cellType === "code") {
        event.preventDefault();
        void this.runCell(index, wrap);
      }
    });
    body.append(input);

    const outHost = el(dom, "div", "pk-nb-out-host");
    outHost.append(renderOutputs(dom, cell.outputs));
    body.append(outHost);

    wrap.append(gutter, body);
    wrap.dataset.index = String(index);
    wrap.dataset.total = String(total);
    return wrap;
  }

  async runCell(index: number, cellNode: HTMLElement): Promise<void> {
    const cell = this.state.cells[index];
    if (!cell || cell.cellType !== "code") {
      return;
    }
    if (this.busy.has(index)) {
      return;
    }
    this.busy.add(index);

    const dom = this.dom;
    const runBtn = cellNode.querySelector<HTMLButtonElement>(".pk-nb-run");
    const countNode = cellNode.querySelector<HTMLElement>(".pk-nb-count");
    const outHost = cellNode.querySelector<HTMLElement>(".pk-nb-out-host");
    runBtn?.classList.add("is-busy");
    if (countNode) {
      countNode.textContent = "…";
    }
    outHost?.replaceChildren(el(dom, "div", "pk-nb-running", "运行中…"));

    try {
      const result = await this.call<NbRunResult>("run", {
        path: this.state.path,
        index,
        source: cell.source,
      });
      cell.outputs = result.outputs || [];
      cell.executionCount = result.executionCount;
      if (countNode) {
        countNode.textContent = String(result.executionCount ?? "");
      }
      outHost?.replaceChildren(renderOutputs(dom, cell.outputs));

      const meta = el(
        dom,
        "div",
        "pk-nb-meta",
        `${result.elapsedMs} ms` + (result.saved ? " · 已写回文件" : " · 未写回"),
      );
      outHost?.append(meta);
      if (result.truncated) {
        outHost?.append(el(dom, "div", "pk-nb-warn", "输出过长，已截断显示"));
      }
    } catch (error) {
      outHost?.replaceChildren(el(dom, "pre", "pk-nb-error", errorMessage(error)));
      if (countNode) {
        countNode.textContent = "";
      }
    } finally {
      this.busy.delete(index);
      runBtn?.classList.remove("is-busy");
    }
  }

  private async restart(host: HTMLElement, restart: HTMLButtonElement): Promise<void> {
    restart.disabled = true;
    restart.textContent = "重启中…";
    try {
      await this.call<Record<string, unknown>>("restart", { path: this.state.path });
      host
        .querySelectorAll<HTMLElement>(".pk-nb-out-host")
        .forEach((node) => node.replaceChildren());
      host.querySelectorAll<HTMLElement>(".pk-nb-count").forEach((node) => {
        node.textContent = "";
      });
      restart.textContent = "已重启";
    } catch (error) {
      restart.textContent = "重启失败";
      console.warn(error);
    } finally {
      setTimeout(() => {
        restart.disabled = false;
        restart.textContent = "重启内核";
      }, 1200);
    }
  }

  /** 渲染整个 notebook。 */
  render(host: HTMLElement, payload: NbLoadPayload): NotebookView {
    const dom = this.dom;
    this.state.cells = (payload.cells || []).map((cell) => Object.assign({}, cell));
    this.state.path = payload.path;
    this.state.dirty = false;

    host.replaceChildren();
    const bar = el(dom, "div", "pk-nb-bar");
    bar.append(el(dom, "span", "pk-nb-title", payload.path.split("/").pop() || ".ipynb"));
    bar.append(
      el(dom, "span", "pk-nb-sub", `${this.state.cells.length} 个单元 · ipykernel 持久内核`),
    );

    const restartBtn = el(dom, "button", "pk-nb-restart", "重启内核");
    restartBtn.type = "button";
    restartBtn.title = "清空内存，重新开始（变量会丢失）";
    restartBtn.addEventListener("click", () => void this.restart(host, restartBtn));
    bar.append(restartBtn);
    host.append(bar);

    const list = el(dom, "div", "pk-nb-cells");
    this.state.cells.forEach((cell, index) =>
      list.append(this.renderCell(cell, index, this.state.cells.length)),
    );
    host.append(list);

    return {
      node: host,
      api: {
        runCell: (index, node) => this.runCell(index, node),
        getState: () => this.state,
      },
    };
  }

  async open(host: HTMLElement, path: string): Promise<NotebookView> {
    const dom = this.dom;
    host.replaceChildren(el(dom, "div", "pk-nb-loading", "正在读取笔记本…"));
    try {
      const payload = await this.call<NbLoadPayload>("load", { path });
      return this.render(host, payload);
    } catch (error) {
      host.replaceChildren();
      const box = el(dom, "div", "pk-nb-failed");
      box.append(el(dom, "p", "pk-nb-failed-title", "打不开这个笔记本"));
      box.append(el(dom, "pre", "pk-nb-error", errorMessage(error)));
      box.append(
        el(
          dom,
          "p",
          "pk-nb-hint",
          "笔记本内核由工作台插件提供。若一直失败，检查插件里的 nb_runner.py 与 Python 环境是否可用。",
        ),
      );
      host.append(box);
      throw error;
    }
  }
}
