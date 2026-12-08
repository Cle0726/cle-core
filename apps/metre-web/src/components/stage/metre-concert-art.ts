/**
 * 纯像素艺术模块（K[kx9] 1:1 视觉还原 Lane C）：导出三个独立的 Lit 自定义元素——
 * `<metre-concert-skyline>`（像素音乐厅拱门/看台剪影）、`<metre-concert-cat>`
 * （像素黑猫坐姿）、`<metre-concert-mark>`（13×11 像素节拍器 M Logo）。
 *
 * 每个元素都只画 SVG（`shape-rendering="crispEdges"`，零外链图片、零 !important、
 * 零第三方品牌词），由调用方（`metre-composer-bar.ts` / `metre-home-stage.ts`）
 * 挂到各自的展示位里；本文件不持有任何业务状态，也不读 thread/engine 数据。
 *
 * 配色来源与取舍（审阅请对照真机基线图 `metre-board-{day,night}.png`）：
 * `tokens.css` 的语义变量（--metre-text/--metre-muted/...）没有覆盖这里需要的
 * 音乐厅剪影蓝灰调 / 猫瞳periwinkle蓝这类专属色，而 `tokens.css` 本身在这条
 * 改动里是禁区（见文件头的严格范围注释）。所以这里按 `tokens.css` 已有的
 * `:root` + `:root[data-theme="dark"]` 套路，自建一组仅在本文件三个元素的
 * `:host` 上生效的局部语义变量，日间给字面量默认值，夜间用 `:host-context
 * ([data-theme="dark"])` 覆盖——自定义属性能穿透 shadow root 继承，但
 * `data-theme` 挂在文档根上、不在这三个元素的 shadow tree 内，所以必须用
 * `:host-context()` 而不是单纯的后代选择器。两套字面量色值均从上游像素资产
 * 原文抄出，不是我瞎猜的：
 *   - 音乐厅看台剪影（hall/edge 色阶）与猫的日夜配色：
 *     `laolao-metre-backdrop.js` 的 `PALETTES.dark` / `PALETTES.light`
 *     （`hall1/hall2/hall3`、`cat/cat2/cat3`、`eye/eyeHi/eyeLo`）。
 *   - 猫的坐姿像素网格（16×16）：`laolao-metre-cat-frames.js` 的 `SIT0` 基础
 *     姿势叠加同文件 `SIT` 的冷光高光编辑（`R` 格），原样照抄，未改一个像素。
 *   - 13×11 像素 M Logo 网格：`laolao-metre-brand.js` 的 `LOGO` 常量，原样照抄。
 * 看台剪影本身（拱廊起伏的具体像素）是本文件新画的简化静态版本——上游
 * `laolao-metre-backdrop.js` 画的是一整套运行时透视/看台/灯光程序化渲染
 * （上千行，给首页大背景用），不是这里需要的、贴在输入框上方约 36px 高的
 * 小尺寸装饰条；这里只挪用它的权威配色，剪影形状按文档描述（起伏拱廊 +
 * 稀疏暖色窗点 + 底排冷光灯点）重新画一版适配小尺寸的静态网格。
 */
import { LitElement, css, html, svg, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";

// ---------------------------------------------------------------------------
// 13×11 像素 M Logo（原样照抄 laolao-metre-brand.js 的 LOGO 常量）：
// '#' 为实格（主墨色），'@' 为摆锤头（强调色）。
// ---------------------------------------------------------------------------
const LOGO_ROWS: readonly string[] = [
  "...##...##...",
  "...##...##...",
  "...##...##...",
  "..#..#.@@.#..",
  "..#..#.@@.#..",
  "..#..#.#..#..",
  "..#...#...#..",
  ".#....#....#.",
  ".#....#....#.",
  ".#....#....#.",
  "#############",
];
export const CONCERT_MARK_COLS = 13;
export const CONCERT_MARK_ROWS = 11;

interface PixelCell {
  readonly x: number;
  readonly y: number;
}

/** Parses a '#'/'@'/'.' row grid into separate ink/accent cell lists. */
function splitMarkCells(rows: readonly string[]): {
  readonly ink: readonly PixelCell[];
  readonly accent: readonly PixelCell[];
} {
  const ink: PixelCell[] = [];
  const accent: PixelCell[] = [];
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === "#") {
        ink.push({ x, y });
      }
      if (ch === "@") {
        accent.push({ x, y });
      }
    });
  });
  return { ink, accent };
}

const MARK_CELLS = splitMarkCells(LOGO_ROWS);

@customElement("metre-concert-mark")
export class MetreConcertMark extends LitElement {
  static override styles = css`
    :host {
      display: inline-block;
      line-height: 0;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
      color: var(--metre-text);
    }
    .accent {
      fill: var(--metre-accent);
    }
  `;

  override render(): TemplateResult {
    return html`
      <svg
        viewBox="0 0 ${CONCERT_MARK_COLS} ${CONCERT_MARK_ROWS}"
        shape-rendering="crispEdges"
        role="img"
        aria-label="Metre 像素标志"
      >
        ${MARK_CELLS.ink.map(
          (cell) => svg`<rect x=${cell.x} y=${cell.y} width="1" height="1" fill="currentColor" />`,
        )}
        ${MARK_CELLS.accent.map(
          (cell) => svg`<rect x=${cell.x} y=${cell.y} width="1" height="1" class="accent" />`,
        )}
      </svg>
    `;
  }
}

// ---------------------------------------------------------------------------
// 像素黑猫坐姿（16×16，原样照抄 laolao-metre-cat-frames.js 的 SIT0 基础姿势 +
// SIT 的冷光高光编辑；K=身体墨色，R=冷光高光，E=瞳孔核心，H=瞳孔高光）。
// ---------------------------------------------------------------------------
const CAT_SIT_ROWS: readonly string[] = [
  "................",
  "....K.....K.....",
  "....KK...KK.....",
  "....KRK.KRK.....",
  "....RKKKKKK.....",
  "...KKKKKKKKK....",
  "...KEHKKKHEK....",
  "...KKKKRKKKK....",
  "....KKKKKKKKR...",
  ".....KKKKKKKKR..",
  ".....KKKKKKKKKK.",
  ".....RKKKKKKKKK.",
  ".....RKKKKKKKKKK",
  ".....KK.KKKKKKKK",
  "...KKKKKKKKKKKK.",
  "................",
];
export const CONCERT_CAT_COLS = 16;
export const CONCERT_CAT_ROWS = 15;

type CatCellKind = "body" | "rim" | "eyeCore" | "eyeHi";

const CAT_CELL_CLASS: Readonly<Record<string, CatCellKind>> = {
  K: "body",
  R: "rim",
  E: "eyeCore",
  H: "eyeHi",
};

interface CatCell extends PixelCell {
  readonly kind: CatCellKind;
}

function buildCatCells(rows: readonly string[]): readonly CatCell[] {
  const cells: CatCell[] = [];
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const kind = CAT_CELL_CLASS[ch];
      if (kind) {
        cells.push({ x, y, kind });
      }
    });
  });
  return cells;
}

const CAT_CELLS = buildCatCells(CAT_SIT_ROWS);

@customElement("metre-concert-cat")
export class MetreConcertCat extends LitElement {
  static override styles = css`
    :host {
      display: inline-block;
      line-height: 0;
      /* 日间：近炭黑身体 + 暖灰冷光边 + 钴蓝瞳孔（抄 laolao-metre-backdrop.js
         PALETTES.light 的 cat/cat3/eye/eyeHi）。 */
      --metre-concert-cat-body: #1b1a18;
      --metre-concert-cat-rim: #33302c;
      --metre-concert-cat-eye: #6c86ea;
      --metre-concert-cat-eye-hi: #eaf0ff;
    }
    :host-context([data-theme="dark"]) {
      /* 夜间：接近纯黑身体 + 淡蓝冷光轮廓 + 更亮的 periwinkle 瞳孔（抄同文件
         PALETTES.dark 的 cat/cat3/eye/eyeHi）。 */
      --metre-concert-cat-body: #0e0e10;
      --metre-concert-cat-rim: #1c1c25;
      --metre-concert-cat-eye: #7f97f5;
      --metre-concert-cat-eye-hi: #eaf0ff;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    .body {
      fill: var(--metre-concert-cat-body);
    }
    .rim {
      fill: var(--metre-concert-cat-rim);
    }
    .eye-core {
      fill: var(--metre-concert-cat-eye);
    }
    .eye-hi {
      fill: var(--metre-concert-cat-eye-hi);
    }
  `;

  override render(): TemplateResult {
    return html`
      <svg
        viewBox="0 0 ${CONCERT_CAT_COLS} ${CONCERT_CAT_ROWS}"
        shape-rendering="crispEdges"
        aria-hidden="true"
      >
        ${CAT_CELLS.map((cell) => {
          const cls =
            cell.kind === "body"
              ? "body"
              : cell.kind === "rim"
                ? "rim"
                : cell.kind === "eyeCore"
                  ? "eye-core"
                  : "eye-hi";
          return svg`<rect x=${cell.x} y=${cell.y} width="1" height="1" class=${cls} />`;
        })}
      </svg>
    `;
  }
}

// ---------------------------------------------------------------------------
// 像素音乐厅拱门/看台剪影：起伏的拱廊屋脊（三角波，`archPeriod` 一拱一周期）+
// 稀疏暖色窗点（拱顶附近）+ 底排冷光灯点。纯函数先生成网格，组件只管上色。
// ---------------------------------------------------------------------------
export type HallBand = 0 | 1 | 2 | 3;

const DEFAULT_SKYLINE_COLS = 40;
const DEFAULT_SKYLINE_ROWS = 9;
const DEFAULT_SKYLINE_ARCH_PERIOD = 8;
const SKYLINE_MIN_PILLAR_ROWS = 3;

/** One triangle-wave arch cycle's filled height (in rows) for column `x`. */
function archHeight(x: number, rows: number, archPeriod: number): number {
  const phase = ((x % archPeriod) + archPeriod) % archPeriod;
  const triangle = 1 - Math.abs((phase / archPeriod) * 2 - 1);
  const peak = rows - 1;
  return SKYLINE_MIN_PILLAR_ROWS + Math.round(triangle * (peak - SKYLINE_MIN_PILLAR_ROWS));
}

/**
 * Builds the skyline's filled-cell brightness-band grid: 0 = sky (not
 * filled), 1 = outer edge band, 2 = mid band, 3 = brightest band at each
 * arch's crown column -- mirrors backdrop.js's center-brighter hall1/2/3
 * banding, simplified to a column-distance-from-crown falloff.
 */
export function buildHallSilhouette(
  cols: number = DEFAULT_SKYLINE_COLS,
  rows: number = DEFAULT_SKYLINE_ROWS,
  archPeriod: number = DEFAULT_SKYLINE_ARCH_PERIOD,
): ReadonlyArray<ReadonlyArray<HallBand>> {
  const grid: HallBand[][] = [];
  for (let y = 0; y < rows; y += 1) {
    const row: HallBand[] = [];
    for (let x = 0; x < cols; x += 1) {
      const height = archHeight(x, rows, archPeriod);
      if (y < rows - height) {
        row.push(0);
        continue;
      }
      const phase = ((x % archPeriod) + archPeriod) % archPeriod;
      const distFromCrown = Math.abs(phase - archPeriod / 2) / (archPeriod / 2);
      row.push(distFromCrown < 0.3 ? 3 : distFromCrown < 0.7 ? 2 : 1);
    }
    grid.push(row);
  }
  return grid;
}

/** Sparse warm window dots near each arch's crown, one row below the roofline. */
export function buildHallWindows(
  cols: number = DEFAULT_SKYLINE_COLS,
  rows: number = DEFAULT_SKYLINE_ROWS,
  archPeriod: number = DEFAULT_SKYLINE_ARCH_PERIOD,
): readonly PixelCell[] {
  const cells: PixelCell[] = [];
  for (let x = Math.floor(archPeriod / 2); x < cols; x += archPeriod) {
    const height = archHeight(x, rows, archPeriod);
    const y = rows - height + 2;
    if (y > 0 && y < rows) {
      cells.push({ x, y });
    }
  }
  return cells;
}

/** Pale ground-level lamp dots along the silhouette's base row. */
export function buildHallLamps(
  cols: number = DEFAULT_SKYLINE_COLS,
  rows: number = DEFAULT_SKYLINE_ROWS,
): readonly PixelCell[] {
  const cells: PixelCell[] = [];
  for (let x = 1; x < cols; x += 6) {
    cells.push({ x, y: rows - 1 });
  }
  return cells;
}

@customElement("metre-concert-skyline")
export class MetreConcertSkyline extends LitElement {
  /** Columns in the generated arch grid; widen for a longer silhouette strip. */
  @property({ type: Number }) cols = DEFAULT_SKYLINE_COLS;

  /** Rows in the generated arch grid; this is also the silhouette's aspect-ratio height. */
  @property({ type: Number }) rows = DEFAULT_SKYLINE_ROWS;

  /** Columns per arch repeat. */
  @property({ type: Number, attribute: "arch-period" }) archPeriod = DEFAULT_SKYLINE_ARCH_PERIOD;

  static override styles = css`
    :host {
      display: inline-block;
      line-height: 0;
      /* 日间：浅灰看台（抄 laolao-metre-backdrop.js PALETTES.light 的
         hall1/hall2/hall3），暖灰窗点，暖灰地灯。 */
      --metre-concert-hall-edge: #f5f3ef;
      --metre-concert-hall-mid: #f2f0ea;
      --metre-concert-hall-core: #eeebe4;
      --metre-concert-hall-window: #b4ad9f;
      --metre-concert-hall-lamp: #9c9587;
    }
    :host-context([data-theme="dark"]) {
      /* 夜间：暗夜微蓝灰看台（抄同文件 PALETTES.dark 的 hall1/hall2/hall3），
         暗金窗点，冷灰地灯。 */
      --metre-concert-hall-edge: #17171a;
      --metre-concert-hall-mid: #191a1f;
      --metre-concert-hall-core: #1c1d25;
      --metre-concert-hall-window: #48453a;
      --metre-concert-hall-lamp: #808188;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    .band-1 {
      fill: var(--metre-concert-hall-edge);
    }
    .band-2 {
      fill: var(--metre-concert-hall-mid);
    }
    .band-3 {
      fill: var(--metre-concert-hall-core);
    }
    .window {
      fill: var(--metre-concert-hall-window);
    }
    .lamp {
      fill: var(--metre-concert-hall-lamp);
    }
  `;

  override render(): TemplateResult {
    const grid = buildHallSilhouette(this.cols, this.rows, this.archPeriod);
    const windows = buildHallWindows(this.cols, this.rows, this.archPeriod);
    const lamps = buildHallLamps(this.cols, this.rows);
    return html`
      <svg
        viewBox="0 0 ${this.cols} ${this.rows}"
        shape-rendering="crispEdges"
        aria-hidden="true"
      >
        ${grid.map((row, y) =>
          row.map((band, x) =>
            band === 0
              ? nothing
              : svg`<rect x=${x} y=${y} width="1" height="1" class="band-${band}" />`,
          ),
        )}
        ${windows.map(
          (cell) => svg`<rect x=${cell.x} y=${cell.y} width="1" height="1" class="window" />`,
        )}
        ${lamps.map(
          (cell) => svg`<rect x=${cell.x} y=${cell.y} width="1" height="1" class="lamp" />`,
        )}
      </svg>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-concert-mark": MetreConcertMark;
    "metre-concert-cat": MetreConcertCat;
    "metre-concert-skyline": MetreConcertSkyline;
  }
}
