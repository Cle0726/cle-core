/**
 * Native canonical data-only teaching models for Learning Devices
 * (migrated verbatim in behavior from `laolao-learning-devices-engine.js`).
 *
 * Covers Zener parallel regulator, TI SN74LS138 decoder, SN74LS151 mux,
 * SN74LS161A synchronous 4-bit counter, and illustrated guide normalization.
 */

export type DeviceKind = "device_lab" | "illustrated_guide";
export type DeviceName = "zener" | "decoder138" | "mux151" | "counter161";

export const DEVICE_KINDS: ReadonlySet<DeviceKind> = new Set(["device_lab", "illustrated_guide"]);

export interface DeviceFieldSpec {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly value: number;
  readonly step: number;
}

export interface DeviceDefinitionSpec {
  readonly title: string;
  readonly topic: string;
  readonly fields: readonly DeviceFieldSpec[];
}

type RawFieldTuple =
  | readonly [string, string]
  | readonly [string, string, string, number, number, number]
  | readonly [string, string, string, number, number, number, number];

function toFields(tuples: readonly RawFieldTuple[]): readonly DeviceFieldSpec[] {
  return tuples.map(([key, label, unit = "", min = 0, max = 1, value = 0, step = 1]) => ({
    key,
    label,
    unit,
    min,
    max,
    value,
    step,
  }));
}

export const DEVICES: Readonly<Record<DeviceName, DeviceDefinitionSpec>> = Object.freeze({
  zener: {
    title: "稳压管并联稳压实验",
    topic: "ee5",
    fields: toFields([
      ["Vin", "输入电压", "V", 0, 36, 12, 0.1],
      ["R", "限流电阻", "Ω", 10, 10000, 330, 1],
      ["RL", "负载电阻", "Ω", 50, 100000, 1000, 10],
      ["Vz", "稳压值", "V", 2, 24, 5.1, 0.1],
      ["Izmin", "最小稳压电流", "mA", 0, 20, 1, 0.1],
      ["Pmax", "稳压管额定功率", "W", 0.1, 5, 0.5, 0.1],
      ["PRmax", "电阻额定功率", "W", 0.125, 10, 0.5, 0.125],
    ]),
  },
  decoder138: {
    title: "74LS138 译码器",
    topic: "ee9",
    fields: toFields([
      ["A", "A（最低位）"],
      ["B", "B"],
      ["C", "C（最高位）"],
      ["G1", "G1（高有效）", "", 0, 1, 1],
      ["G2A", "/G2A（低有效）"],
      ["G2B", "/G2B（低有效）"],
    ]),
  },
  mux151: {
    title: "74LS151 数据选择器",
    topic: "ee9",
    fields: toFields([
      ["A", "A（最低位）"],
      ["B", "B"],
      ["C", "C（最高位）"],
      ["G", "/G（低有效）"],
      ...Array.from(
        { length: 8 },
        (_, i): RawFieldTuple => [`D${i}`, `数据 D${i}`, "", 0, 1, i % 2],
      ),
    ]),
  },
  counter161: {
    title: "74LS161 同步计数器",
    topic: "ee10",
    fields: toFields([
      ["CLR_n", "/CLR（异步清零）", "", 0, 1, 1],
      ["LOAD_n", "/LOAD（同步装数）", "", 0, 1, 1],
      ["ENP", "ENP", "", 0, 1, 1],
      ["ENT", "ENT", "", 0, 1, 1],
      ["CLK", "CP 时钟"],
      ["DATA", "并行数据 DCBA", "", 0, 15, 9],
    ]),
  },
});

export interface GuideImageSpec {
  url: string;
  alt: string;
  caption: string;
}

export interface GuideCardSpec {
  id: string;
  title: string;
  body: string;
  image: GuideImageSpec | null;
  diagram: string;
}

export interface GuideSizeSpec {
  label: string;
  width: number;
  height: number;
}

export interface GuideTableSpec {
  columns: string[];
  rows: string[][];
}

export interface NormalizedIllustratedGuide {
  kind: "illustrated_guide";
  title: string;
  definition: {
    cards: GuideCardSpec[];
    sizes: GuideSizeSpec[];
    table: GuideTableSpec | null;
  };
}

export interface NormalizedDeviceLab {
  kind: "device_lab";
  title: string;
  definition: {
    device: DeviceName;
    initial: number;
    values: Record<string, number>;
    minterms: number[];
    exampleFields: string[];
  };
}

export type NormalizedDeviceSpec = NormalizedIllustratedGuide | NormalizedDeviceLab;

export interface ZenerAnalysis {
  Vo: number;
  IR: number;
  IL: number;
  Iz: number;
  Pz: number;
  PR: number;
  enoughCurrent: boolean;
  regulated: boolean;
  region: "未击穿" | "临界区" | "功率超限" | "稳压区";
  warnings: string[];
  Rmax: number;
  Rmin: number;
}

export interface Decoder138Analysis {
  enabled: boolean;
  selected: number | null;
  outputs: number[];
  F: 0 | 1;
}

export interface Mux151Analysis {
  enabled: boolean;
  selected: number | null;
  Y: number;
  W: number;
}

export interface Counter161Analysis {
  q: number;
  binary: string;
  RCO: 0 | 1;
}

export type DeviceAnalysisResult =
  | ZenerAnalysis
  | Decoder138Analysis
  | Mux151Analysis
  | Counter161Analysis;

export interface CounterHistoryPoint {
  values: Record<string, number>;
  q: number;
  reason: string;
}

export interface DeviceLabState {
  values: Record<string, number>;
  q: number;
  seen: string[];
  cursor: number;
  history: CounterHistoryPoint[];
}

export interface IllustratedGuideState {
  selected: string;
  size: number;
}

export type DeviceRecord =
  | {
      id?: string;
      kind: "illustrated_guide";
      definition: NormalizedIllustratedGuide["definition"];
      state: IllustratedGuideState;
    }
  | {
      id?: string;
      kind: "device_lab";
      definition: NormalizedDeviceLab["definition"];
      state: DeviceLabState;
    };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) {
    throw new Error(message);
  }
}

const cleanText = (v: unknown, maxLen = 500): string =>
  String(v ?? "")
    .trim()
    .slice(0, maxLen);

function valuesFor(
  device: DeviceName,
  values: Record<string, unknown> = {},
): Record<string, number> {
  assert(isPlainObject(values), "实验参数需要是对象");
  const fields = DEVICES[device].fields;
  assert(
    Object.keys(values).every((k) => fields.some((f) => f.key === k)),
    "存在未知的实验参数",
  );
  return Object.fromEntries(
    fields.map((f) => {
      const value = values[f.key] ?? f.value;
      assert(
        typeof value === "number" && Number.isFinite(value) && value >= f.min && value <= f.max,
        `${f.label}超出范围`,
      );
      assert(device === "zener" || Number.isInteger(value), `${f.label}需要整数`);
      return [f.key, value];
    }),
  );
}

function normalizeGuideImage(raw: unknown): GuideImageSpec | null {
  if (!raw) {
    return null;
  }
  assert(isPlainObject(raw), "图片格式不正确");
  const url = cleanText(raw.url, 2000);
  assert(
    url.startsWith("https://") || /^\/(?!\/)[^\r\n]*$/.test(url),
    "图片需要 https 或应用内的真实资源地址",
  );
  const parsed = new URL(url, "https://app.invalid");
  let hasControlChar = false;
  for (let i = 0; i < url.length; i++) {
    if (url.charCodeAt(i) < 32) {
      hasControlChar = true;
      break;
    }
  }
  assert(!parsed.username && !parsed.password && !hasControlChar, "图片地址不正确");
  return {
    url,
    alt: cleanText(raw.alt, 300) || "讲解插图",
    caption: cleanText(raw.caption, 400),
  };
}

export function normalizeDevice(payload: {
  kind: string;
  topic?: string;
  visual: unknown;
}): NormalizedDeviceSpec {
  const spec = payload.visual;
  assert(isPlainObject(spec), "请提供 visual 定义");
  if (payload.kind === "illustrated_guide") {
    assert(
      Array.isArray(spec.cards) && spec.cards.length >= 1 && spec.cards.length <= 8,
      "图文说明需要 1–8 张卡片",
    );
    const cards: GuideCardSpec[] = spec.cards.map((c, i) => {
      assert(isPlainObject(c) && cleanText(c.title, 120), "每张卡片需要标题");
      const diagram = typeof c.diagram === "string" ? c.diagram : "";
      if (diagram) {
        assert([...Object.keys(DEVICES), "memory"].includes(diagram), "不支持这幅内置示意图");
      }
      return {
        id: cleanText(c.id || `card-${i + 1}`, 80),
        title: cleanText(c.title, 120),
        body: cleanText(c.body, 2200),
        image: normalizeGuideImage(c.image),
        diagram,
      };
    });
    assert(new Set(cards.map((c) => c.id)).size === cards.length, "卡片编号不能重复");
    const rawSizes = Array.isArray(spec.sizes) ? spec.sizes : [];
    const sizes: GuideSizeSpec[] = rawSizes.map((s) => {
      assert(
        isPlainObject(s) &&
          Number.isInteger(s.width) &&
          Number.isInteger(s.height) &&
          (s.width as number) >= 64 &&
          (s.height as number) >= 64 &&
          (s.width as number) <= 4096 &&
          (s.height as number) <= 4096,
        "画布尺寸需要 64–4096 的整数像素",
      );
      return {
        label: cleanText(s.label, 80),
        width: s.width as number,
        height: s.height as number,
      };
    });
    assert(sizes.length <= 6, "最多 6 种画布比例");
    let table: GuideTableSpec | null = null;
    if (spec.table) {
      assert(isPlainObject(spec.table), "对比表格式不正确");
      const { columns, rows } = spec.table;
      assert(
        Array.isArray(columns) &&
          columns.length >= 2 &&
          columns.length <= 6 &&
          Array.isArray(rows) &&
          rows.length <= 30,
        "对比表需要 2–6 列、最多 30 行",
      );
      assert(
        rows.every(
          (r) =>
            Array.isArray(r) &&
            r.length === columns.length &&
            r.every((cell) => typeof cell === "string" || typeof cell === "number"),
        ),
        "对比表单元格格式不正确",
      );
      table = {
        columns: columns.map((v) => cleanText(v, 100)),
        rows: rows.map((r) => (r as Array<string | number>).map((v) => cleanText(v, 500))),
      };
    }
    return {
      kind: "illustrated_guide",
      title: cleanText(payload.topic || "图解与对比", 160),
      definition: { cards, sizes, table },
    };
  }

  const device = spec.device;
  assert(
    typeof device === "string" && Object.hasOwn(DEVICES, device),
    "device_lab 支持 zener、decoder138、mux151、counter161",
  );
  const deviceName = device as DeviceName;
  const initial = spec.initial ?? 0;
  assert(
    typeof initial === "number" && Number.isInteger(initial) && initial >= 0 && initial <= 15,
    "计数器初值为 0–15",
  );
  const minterms = spec.minterms ?? [];
  assert(
    Array.isArray(minterms) &&
      minterms.length <= 8 &&
      minterms.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 7),
    "最小项需要 0–7 的编号",
  );
  const rawValues = isPlainObject(spec.values) ? spec.values : {};
  return {
    kind: "device_lab",
    title: cleanText(payload.topic || DEVICES[deviceName].title, 160),
    definition: {
      device: deviceName,
      initial,
      values: valuesFor(deviceName, rawValues),
      minterms: [...new Set(minterms as number[])],
      exampleFields: DEVICES[deviceName].fields
        .filter((f) => !Object.hasOwn(rawValues, f.key))
        .map((f) => f.key),
    },
  };
}

export function zenerResult(params: Record<string, unknown>): ZenerAnalysis {
  const { Vin, R, RL, Vz, Izmin, Pmax, PRmax } = valuesFor("zener", params);
  const unclamped = (Vin * RL) / (R + RL);
  const clamped = unclamped >= Vz;
  const Vo = clamped ? Vz : unclamped;
  const IR = (Vin - Vo) / R;
  const IL = Vo / RL;
  const Iz = Math.max(0, IR - IL);
  const Pz = Vo * Iz;
  const PR = IR * IR * R;
  const enoughCurrent = clamped && Iz >= Izmin / 1000;
  const warnings: string[] = [];
  if (!clamped) {
    warnings.push("稳压管未进入反向击穿，输出按电阻分压变化。");
  } else if (!enoughCurrent) {
    warnings.push("电流低于设定最小稳压电流，实际器件不能保证稳压。");
  }
  if (Pz > Pmax) {
    warnings.push("稳压管功率超过额定值。");
  }
  if (PR > PRmax) {
    warnings.push("限流电阻功率超过额定值。");
  }
  return {
    Vo,
    IR,
    IL,
    Iz,
    Pz,
    PR,
    enoughCurrent,
    regulated: enoughCurrent && Pz <= Pmax && PR <= PRmax,
    region: !clamped
      ? "未击穿"
      : !enoughCurrent
        ? "临界区"
        : Pz > Pmax || PR > PRmax
          ? "功率超限"
          : "稳压区",
    warnings,
    Rmax: (Vin - Vz) / (Vz / RL + Izmin / 1000),
    Rmin: (Vin - Vz) / (Vz / RL + Pmax / Vz),
  };
}

export function deviceResult(
  device: DeviceName,
  values: Record<string, unknown>,
  q = 0,
  minterms: readonly number[] = [],
): DeviceAnalysisResult {
  const p = valuesFor(device, values);
  if (device === "zener") {
    return zenerResult(p);
  }
  if (device === "decoder138") {
    const enabled = p.G1 === 1 && p.G2A === 0 && p.G2B === 0;
    const selected = p.C * 4 + p.B * 2 + p.A;
    return {
      enabled,
      selected: enabled ? selected : null,
      outputs: Array.from({ length: 8 }, (_, i) => (enabled && i === selected ? 0 : 1)),
      F: enabled && minterms.includes(selected) ? 1 : 0,
    };
  }
  if (device === "mux151") {
    const selected = p.C * 4 + p.B * 2 + p.A;
    const Y = p.G ? 0 : p[`D${selected}`];
    return { enabled: p.G === 0, selected: p.G ? null : selected, Y, W: 1 - Y };
  }
  return { q, binary: q.toString(2).padStart(4, "0"), RCO: p.ENT === 1 && q === 15 ? 1 : 0 };
}

function counterTransition(
  q: number,
  previous: Record<string, number>,
  p: Record<string, number>,
): { q: number; reason: string } {
  if (!p.CLR_n) {
    return { q: 0, reason: "异步清零：无需等待 CP" };
  }
  if (previous.CLK === 0 && p.CLK === 1) {
    if (!p.LOAD_n) {
      return { q: p.DATA, reason: "CP 上升沿：同步装数" };
    }
    if (p.ENP && p.ENT) {
      return {
        q: (q + 1) % 16,
        reason: q === 15 ? "CP 上升沿：15 → 0 回卷" : "CP 上升沿：加 1",
      };
    }
    return { q, reason: "计数使能不足：保持" };
  }
  return { q, reason: "未出现上升沿：保持" };
}

export function createDeviceState(
  normalized: NormalizedDeviceSpec,
  previous?: DeviceRecord,
): IllustratedGuideState | DeviceLabState {
  if (previous && JSON.stringify(previous.definition) === JSON.stringify(normalized.definition)) {
    return structuredClone(previous.state);
  }
  if (normalized.kind === "illustrated_guide") {
    return { selected: normalized.definition.cards[0].id, size: 0 };
  }
  const values = structuredClone(normalized.definition.values);
  const q = values.CLR_n === 0 ? 0 : normalized.definition.initial;
  return {
    values,
    q,
    seen: [],
    cursor: 0,
    history: [{ values: structuredClone(values), q, reason: "初始状态" }],
  };
}

export function saveDeviceState(
  record: DeviceRecord,
  patch: Record<string, unknown>,
): IllustratedGuideState | DeviceLabState {
  assert(isPlainObject(patch), "交互状态格式不正确");
  if (record.kind === "illustrated_guide") {
    const next = structuredClone(record.state);
    const d = record.definition;
    assert(
      Object.keys(patch).every((k) => ["selected", "size"].includes(k)),
      "图文状态包含未知字段",
    );
    if (patch.selected !== undefined) {
      assert(
        typeof patch.selected === "string" && d.cards.some((c) => c.id === patch.selected),
        "卡片不存在",
      );
      next.selected = patch.selected;
    }
    if (patch.size !== undefined) {
      assert(
        typeof patch.size === "number" &&
          Number.isInteger(patch.size) &&
          patch.size >= 0 &&
          patch.size < d.sizes.length,
        "比例不存在",
      );
      next.size = patch.size;
    }
    return next;
  }

  const next = structuredClone(record.state);
  const d = record.definition;
  assert(
    Object.keys(patch).every((k) => ["values", "events", "cursor"].includes(k)),
    "实验状态包含未知字段",
  );
  if (d.device !== "counter161") {
    assert(!patch.events && patch.cursor === undefined, "当前实验没有时钟事件");
    if (patch.values) {
      assert(isPlainObject(patch.values), "实验参数需要是对象");
      next.values = valuesFor(d.device, { ...next.values, ...patch.values });
    }
    return next;
  }
  assert(!patch.values, "计数器输入需要按事件顺序修改");
  if (patch.events) {
    assert(
      Array.isArray(patch.events) && patch.events.length <= 100,
      "一次最多 100 个时钟/输入事件",
    );
    for (const event of patch.events) {
      assert(
        isPlainObject(event) &&
          typeof event.id === "string" &&
          /^[a-zA-Z0-9_-]{1,100}$/.test(event.id) &&
          typeof event.type === "string" &&
          ["inputs", "tick", "reset"].includes(event.type),
        "计数器事件格式不正确",
      );
      if (next.seen.includes(event.id)) {
        continue;
      }
      if (event.type === "reset") {
        const fresh = createDeviceState({
          kind: "device_lab",
          title: DEVICES[d.device].title,
          definition: d,
        }) as DeviceLabState;
        Object.assign(next, fresh, { seen: next.seen });
      } else {
        const update = (values: Record<string, number>): void => {
          const transition = counterTransition(next.q, next.values, values);
          next.values = values;
          next.q = transition.q;
          next.history.push({
            values: structuredClone(values),
            q: next.q,
            reason: transition.reason,
          });
        };
        if (event.type === "inputs") {
          assert(isPlainObject(event.values), "缺少输入事件参数");
          update(valuesFor(d.device, { ...next.values, ...event.values }));
        } else {
          update({ ...next.values, CLK: 0 });
          update({ ...next.values, CLK: 1 });
          update({ ...next.values, CLK: 0 });
        }
        next.history = next.history.slice(-64);
        next.cursor = next.history.length - 1;
      }
      next.seen = [...next.seen, event.id].slice(-256);
    }
  }
  if (patch.cursor !== undefined) {
    assert(
      typeof patch.cursor === "number" &&
        Number.isInteger(patch.cursor) &&
        patch.cursor >= 0 &&
        patch.cursor < next.history.length,
      "观察步骤不存在",
    );
    next.cursor = patch.cursor;
  }
  return next;
}

export function applyDevicePatchBatched(
  record: DeviceRecord,
  patch: Record<string, unknown>,
): IllustratedGuideState | DeviceLabState {
  if (record.kind !== "device_lab" || !Array.isArray(patch.events) || patch.events.length <= 100) {
    return saveDeviceState(record, patch);
  }
  let state = record.state;
  for (let i = 0; i < patch.events.length; i += 80) {
    const chunk = patch.events.slice(i, i + 80);
    const nextPatch: Record<string, unknown> = {
      ...patch,
      events: chunk,
      ...(i + 80 < patch.events.length ? { cursor: undefined } : {}),
    };
    state = saveDeviceState({ ...record, state }, nextPatch) as DeviceLabState;
  }
  return state;
}

export function deviceContext(record: DeviceRecord): Record<string, unknown> {
  if (record.kind === "illustrated_guide") {
    return {
      selected: record.state.selected,
      size: record.definition.sizes[record.state.size] ?? null,
    };
  }
  return {
    device: record.definition.device,
    values: record.state.values,
    result: deviceResult(
      record.definition.device,
      record.state.values,
      record.state.q,
      record.definition.minterms,
    ),
    ...(record.definition.device === "counter161"
      ? { recent: record.state.history.slice(-4) }
      : {}),
  };
}
