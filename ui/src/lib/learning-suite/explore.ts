/**
 * Native Learning Explore interactive math/physics/digital-logic/protocol labs
 * (migrated from `laolao-learning-explore.js`).
 *
 * Includes SI prefix formatting, all 13 interactive concepts (Ohm, dividers,
 * RC/RL transients, AC sine, RLC series resonance, rectifier, BJT bias, opamp,
 * limits, derivatives, integrals, ODE, IPv4 subnetting), boolean logic AST
 * evaluation, sequential flip-flop/counter waveform calculation, and protocol
 * sequence template formatting. Zero `MutationObserver`, zero `window.__*`.
 */

export const LEARNING_EXPLORE_KINDS = [
  "concept_lab",
  "logic_lab",
  "timing_lab",
  "sequence_lab",
] as const;

export type LearningExploreKind = (typeof LEARNING_EXPLORE_KINDS)[number];

export function clampExplore(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

export function sigExplore(x: number, n = 3): number {
  return Number.isFinite(x) ? Number(Number(x).toPrecision(n)) : x;
}

export function formatExploreNumber(x: number, n = 4): string {
  if (!Number.isFinite(x)) {
    return x > 0 ? "∞" : x < 0 ? "−∞" : "—";
  }
  return String(sigExplore(x, n)).replace("-", "−");
}

const SI_PREFIXES: readonly (readonly [number, string])[] = [
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "μ"],
  [1e-9, "n"],
];

export function formatExploreUnit(x: number, unit = "", n = 3): string {
  if (!Number.isFinite(x)) {
    return `${formatExploreNumber(x)} ${unit}`.trim();
  }
  if (!unit || unit === "°" || unit === "%") {
    return `${formatExploreNumber(x, n)}${unit === "°" ? "°" : unit ? ` ${unit}` : ""}`;
  }
  if (x === 0) {
    return `0 ${unit}`;
  }
  const [scale, prefix] =
    SI_PREFIXES.find(([s]) => Math.abs(x) >= s * 0.9995) ?? SI_PREFIXES[SI_PREFIXES.length - 1];
  return `${formatExploreNumber(x / scale, n)} ${prefix}${unit}`;
}

export const EXPLORE_UNIT_FACTORS: Readonly<Record<string, number>> = Object.freeze({
  kΩ: 1e3,
  μF: 1e-6,
  mH: 1e-3,
});

export const EXPLORE_BASE_UNITS: Readonly<Record<string, string>> = Object.freeze({
  kΩ: "Ω",
  μF: "F",
  mH: "H",
});

export interface ConceptComputeResult {
  formula: string;
  readouts: Array<[label: string, value: string, strong?: boolean]>;
  hint: string;
  [key: string]: unknown;
}

export interface ConceptLabSpec {
  compute: (params: Record<string, unknown>) => ConceptComputeResult;
}

const exp = Math.exp;
const PI = Math.PI;

const CALCULUS_FNS: Record<
  string,
  {
    f: (x: number) => number;
    d: (x: number) => number;
    F: (x: number) => number;
    tex: string;
    dtex: string;
    Ftex: string;
    dom: [number, number];
  }
> = {
  x2: {
    f: (x) => x * x,
    d: (x) => 2 * x,
    F: (x) => x ** 3 / 3,
    tex: "x²",
    dtex: "2x",
    Ftex: "x³/3",
    dom: [-3.2, 3.2],
  },
  x3: {
    f: (x) => x ** 3 - 3 * x,
    d: (x) => 3 * x * x - 3,
    F: (x) => x ** 4 / 4 - 1.5 * x * x,
    tex: "x³ − 3x",
    dtex: "3x² − 3",
    Ftex: "x⁴/4 − 3x²/2",
    dom: [-2.6, 2.6],
  },
  sin: {
    f: Math.sin,
    d: Math.cos,
    F: (x) => -Math.cos(x),
    tex: "sin x",
    dtex: "cos x",
    Ftex: "−cos x",
    dom: [-3.5, 3.5],
  },
  exp: { f: Math.exp, d: Math.exp, F: Math.exp, tex: "eˣ", dtex: "eˣ", Ftex: "eˣ", dom: [-3, 2.2] },
  ln: {
    f: Math.log,
    d: (x) => 1 / x,
    F: (x) => x * Math.log(x) - x,
    tex: "ln x",
    dtex: "1/x",
    Ftex: "x ln x − x",
    dom: [0.05, 4],
  },
  line: {
    f: (x) => 2 * x + 1,
    d: () => 2,
    F: (x) => x * x + x,
    tex: "2x + 1",
    dtex: "2",
    Ftex: "x² + x",
    dom: [-3.2, 3.2],
  },
};

const fmt = formatExploreUnit;
const num = formatExploreNumber;

export const LEARNING_EXPLORE_CONCEPTS: Readonly<Record<string, ConceptLabSpec>> = Object.freeze({
  ohm: {
    compute: (p) => {
      const U = Number(p.U);
      const R = Number(p.R);
      const I = U / R;
      return {
        formula: `I = U / R = ${fmt(U, "V")} ÷ ${fmt(R, "Ω")} = ${fmt(I, "A")}`,
        readouts: [
          ["电流 I", fmt(I, "A"), true],
          ["功率 P = UI", fmt(U * I, "W")],
        ],
        hint: "R 不变时 I 与 U 成正比，U 不变时 I 与 R 成反比；直线越陡，电阻越小。",
        I,
      };
    },
  },
  series_divider: {
    compute: (p) => {
      const U = Number(p.U);
      const R1 = Number(p.R1);
      const R2 = Number(p.R2);
      const I = U / (R1 + R2);
      const U1 = I * R1;
      const U2 = I * R2;
      return {
        formula: `U₂ = U · R₂ / (R₁ + R₂) = ${fmt(U, "V")} × ${fmt(R2, "Ω")} / ${fmt(R1 + R2, "Ω")} = ${fmt(U2, "V")}`,
        readouts: [
          ["电流 I", fmt(I, "A")],
          ["U₁", fmt(U1, "V"), true],
          ["U₂", fmt(U2, "V"), true],
          ["总电阻", fmt(R1 + R2, "Ω")],
        ],
        hint: `串联电流处处相等，电压按电阻正比分配：U₁ : U₂ = R₁ : R₂ = ${num(R1 / R2, 3)} : 1。`,
        I,
        U1,
        U2,
      };
    },
  },
  parallel_divider: {
    compute: (p) => {
      const U = Number(p.U);
      const R1 = Number(p.R1);
      const R2 = Number(p.R2);
      const I1 = U / R1;
      const I2 = U / R2;
      const I = I1 + I2;
      const Req = (R1 * R2) / (R1 + R2);
      return {
        formula: `I₁ = I · R₂ / (R₁ + R₂) = ${fmt(I, "A")} × ${fmt(R2, "Ω")} / ${fmt(R1 + R2, "Ω")} = ${fmt(I1, "A")}`,
        readouts: [
          ["总电流 I", fmt(I, "A")],
          ["I₁", fmt(I1, "A"), true],
          ["I₂", fmt(I2, "A"), true],
          ["等效电阻", fmt(Req, "Ω")],
        ],
        hint: "并联电压相等，电流按电阻反比分配：I₁ : I₂ = R₂ : R₁；等效电阻比最小的那个还小。",
        I,
        I1,
        I2,
      };
    },
  },
  rc_transient: {
    compute: (p) => {
      const mode = String(p.mode);
      const U = Number(p.U);
      const R = Number(p.R);
      const C = Number(p.C);
      const k = Number(p.k);
      const tau = R * C;
      const t = k * tau;
      const charge = mode === "charge";
      const uc = charge ? U * (1 - exp(-k)) : U * exp(-k);
      const i = (((charge ? 1 : -1) * U) / R) * exp(-k);
      return {
        formula: `${charge ? `u_C = U(1 − e^(−t/τ)) = ${fmt(U, "V")} × (1 − e^(−${num(k, 3)}))` : `u_C = U·e^(−t/τ) = ${fmt(U, "V")} × e^(−${num(k, 3)})`} = ${fmt(uc, "V")}，τ = RC = ${fmt(R, "Ω")} × ${fmt(C, "F")} = ${fmt(tau, "s")}`,
        readouts: [
          ["时间常数 τ", fmt(tau, "s"), true],
          ["时刻 t", fmt(t, "s")],
          ["u_C", fmt(uc, "V"), true],
          ["i_C", fmt(i, "A")],
          [charge ? "已充到" : "还剩", `${num((100 * uc) / U, 3)}%`],
        ],
        hint:
          k >= 3
            ? `t ≥ 3τ 时已${charge ? "充到 95%" : "放到 5%"}以上，工程上认为暂态结束（3τ–5τ）。`
            : `t = τ 时${charge ? "充到 63.2%" : "剩 36.8%"}；电容电压不能突变，电流可以突变。`,
        uc,
        i,
        tau,
      };
    },
  },
  rl_transient: {
    compute: (p) => {
      const mode = String(p.mode);
      const U = Number(p.U);
      const R = Number(p.R);
      const L = Number(p.L);
      const k = Number(p.k);
      const tau = L / R;
      const t = k * tau;
      const I0 = U / R;
      const on = mode === "charge";
      const i = on ? I0 * (1 - exp(-k)) : I0 * exp(-k);
      const uL = on ? U * exp(-k) : -U * exp(-k);
      return {
        formula: `${on ? "i_L = (U/R)(1 − e^(−t/τ))" : "i_L = (U/R)·e^(−t/τ)"} = ${fmt(i, "A")}，τ = L / R = ${fmt(L, "H")} ÷ ${fmt(R, "Ω")} = ${fmt(tau, "s")}`,
        readouts: [
          ["时间常数 τ", fmt(tau, "s"), true],
          ["时刻 t", fmt(t, "s")],
          ["i_L", fmt(i, "A"), true],
          ["u_L", fmt(uL, "V")],
          ["稳态电流", fmt(I0, "A")],
        ],
        hint: "电感电流不能突变；R 越大 τ = L/R 越小，过渡越快（和 RC 电路相反）。",
        tau,
        i,
        uL,
      };
    },
  },
  sine_ac: {
    compute: (p) => {
      const Um = Number(p.Um);
      const Im = Number(p.Im);
      const f = Number(p.f);
      const pu = Number(p.pu);
      const pi = Number(p.pi);
      let phi = ((pu - pi + 540) % 360) - 180;
      if (phi === -180) {
        phi = 180;
      }
      const rel =
        phi === 0
          ? "同相"
          : Math.abs(phi) === 180
            ? "反相"
            : Math.abs(phi) === 90
              ? phi > 0
                ? "电压超前电流 90°（正交）"
                : "电压滞后电流 90°（正交）"
              : phi > 0
                ? `电压超前电流 ${num(phi)}°`
                : `电压滞后电流 ${num(-phi)}°`;
      return {
        formula: `u = ${num(Um)} sin(${num(2 * PI * f, 4)}t ${pu < 0 ? "−" : "+"} ${num(Math.abs(pu))}°) V，i = ${num(Im)} sin(${num(2 * PI * f, 4)}t ${pi < 0 ? "−" : "+"} ${num(Math.abs(pi))}°) A`,
        readouts: [
          ["角频率 ω", `${num(2 * PI * f, 4)} rad/s`],
          ["周期 T", fmt(1 / f, "s")],
          ["U 有效值", fmt(Um / Math.SQRT2, "V"), true],
          ["I 有效值", fmt(Im / Math.SQRT2, "A")],
          ["相位差 φ", `${num(phi)}°`, true],
        ],
        hint: `${rel}。三要素：幅值（最大值 = √2 × 有效值）、角频率 ω = 2πf、初相。`,
        phi,
      };
    },
  },
  rlc_series: {
    compute: (p) => {
      const U = Number(p.U);
      const R = Number(p.R);
      const L = Number(p.L);
      const C = Number(p.C);
      const f = Number(p.f);
      const w = 2 * PI * f;
      const XL = w * L;
      const XC = 1 / (w * C);
      const X = XL - XC;
      const Z = Math.hypot(R, X);
      const I = U / Z;
      const phi = (Math.atan2(X, R) * 180) / PI;
      const f0 = 1 / (2 * PI * Math.sqrt(L * C));
      const nature =
        Math.abs(X) < R * 0.02
          ? "谐振（纯电阻性）"
          : X > 0
            ? "感性（电压超前电流）"
            : "容性（电压滞后电流）";
      return {
        formula: `|Z| = √(R² + (X_L − X_C)²) = √(${fmt(R, "Ω")}² + (${fmt(XL, "Ω")} − ${fmt(XC, "Ω")})²) = ${fmt(Z, "Ω")}`,
        readouts: [
          ["X_L = ωL", fmt(XL, "Ω")],
          ["X_C = 1/ωC", fmt(XC, "Ω")],
          ["|Z|", fmt(Z, "Ω"), true],
          ["电流 I", fmt(I, "A"), true],
          ["φ", `${num(phi, 3)}°`],
          ["cos φ", num(Math.cos((phi * PI) / 180), 3)],
          ["谐振频率 f₀", fmt(f0, "Hz")],
          ["U_L / U_C", `${fmt(I * XL, "V")} / ${fmt(I * XC, "V")}`],
        ],
        hint: `${nature}。f = f₀ = 1/(2π√LC) 时 X_L = X_C，|Z| 最小、电流最大，U_L、U_C 可能远大于电源电压。`,
        XL,
        XC,
        Z,
        I,
        f0,
      };
    },
  },
  rectifier: {
    compute: (p) => {
      const type = String(p.type);
      const filter = String(p.filter);
      const U2 = Number(p.U2);
      const k = type === "bridge" ? (filter === "cap" ? 1.2 : 0.9) : filter === "cap" ? 1 : 0.45;
      const Uo = k * U2;
      return {
        formula: `U_O ≈ ${num(k)} U₂ = ${num(k)} × ${fmt(U2, "V")} = ${fmt(Uo, "V")}`,
        readouts: [
          ["输出平均值 U_O", fmt(Uo, "V"), true],
          ["峰值 √2·U₂", fmt(Math.SQRT2 * U2, "V")],
          ["二极管最高反压", fmt(Math.SQRT2 * U2, "V")],
          ["二极管电流", type === "bridge" ? "I_D = I_O / 2" : "I_D = I_O"],
        ],
        hint:
          type === "bridge"
            ? `桥式：四只二极管两两轮流导通，正负半周都有输出${filter === "cap" ? "；加电容后电压更平、平均值升到约 1.2U₂" : "，平均值 0.9U₂"}。`
            : `半波：只有正半周导通${filter === "cap" ? "；加电容后约 U₂" : "，平均值 0.45U₂"}。`,
        k,
        Uo,
      };
    },
  },
  bjt_bias: {
    compute: (p) => {
      const Vcc = Number(p.Vcc);
      const Rb = Number(p.Rb);
      const Rc = Number(p.Rc);
      const beta = Number(p.beta);
      const IB = Math.max(0, (Vcc - 0.7) / Rb);
      const ICsat = (Vcc - 0.3) / Rc;
      let IC = beta * IB;
      let UCE = Vcc - IC * Rc;
      let region = "放大区";
      if (IB <= 0) {
        IC = 0;
        UCE = Vcc;
        region = "截止区";
      } else if (IC >= ICsat) {
        IC = ICsat;
        UCE = 0.3;
        region = "饱和区";
      }
      return {
        formula: `I_B = (V_CC − U_BE) / R_B = (${num(Vcc)} − 0.7) V ÷ ${fmt(Rb, "Ω")} = ${fmt(IB, "A")}；I_C = βI_B = ${fmt(beta * IB, "A")}；U_CE = V_CC − I_C R_C = ${fmt(UCE, "V")}`,
        readouts: [
          ["I_B", fmt(IB, "A")],
          ["I_C", fmt(IC, "A"), true],
          ["U_CE", fmt(UCE, "V"), true],
          ["工作区", region, true],
          ["I_C(sat)", fmt(ICsat, "A")],
        ],
        hint:
          region === "饱和区"
            ? "βI_B 已超过 I_C(sat)，三极管饱和：I_C 不再受 I_B 控制，U_CE ≈ 0.3 V。把 R_B 调大一点就能回到放大区。"
            : "R_B 变小 → I_B 变大 → Q 点沿负载线向上移；Q 点在负载线中间附近时，输出不容易失真。",
        IB,
        IC,
        UCE,
        ICsat,
        region,
      };
    },
  },
  opamp: {
    compute: (p) => {
      const mode = String(p.mode);
      const R1 = Number(p.R1);
      const Rf = Number(p.Rf);
      const ui = Number(p.ui);
      const Vsat = Number(p.Vsat);
      const Au = mode === "inverting" ? -Rf / R1 : 1 + Rf / R1;
      const ideal = Au * ui;
      const uo = clampExplore(ideal, -Vsat, Vsat);
      const sat = Math.abs(ideal) > Vsat;
      return {
        formula: `${mode === "inverting" ? "A_u = −R_f / R₁" : "A_u = 1 + R_f / R₁"} = ${num(Au, 4)}；u_O = A_u·u_I = ${num(Au, 4)} × ${fmt(ui, "V")} = ${sat ? `${fmt(ideal, "V")} → 限幅 ${fmt(uo, "V")}` : fmt(uo, "V")}`,
        readouts: [
          ["电压放大倍数 A_u", num(Au, 4), true],
          ["输出 u_O", fmt(uo, "V"), true],
          ["状态", sat ? "饱和（非线性区）" : "线性区"],
        ],
        hint: sat
          ? `理想输出超出 ±U_OM，运放进入饱和，只能输出 ${fmt(Math.sign(ideal) * Vsat, "V")}；减小 u_I 或 R_f/R₁ 回到线性区。`
          : mode === "inverting"
            ? "反相比例：虚短 u₋ ≈ u₊ = 0（虚地），虚断 i₋ ≈ 0，所以 u_O = −(R_f/R₁)u_I。"
            : "同相比例：u₋ ≈ u₊ = u_I，输入电阻很大；R_f = 0 时就是电压跟随器。",
        Au,
        uo,
      };
    },
  },
  limit: {
    compute: (p) => {
      const fn = String(p.fn);
      const d = Number(p.d);
      const limits: Record<
        string,
        { f: (x: number) => number; at: string; to: number; tex: string }
      > = {
        sinx: { f: (x) => Math.sin(x) / x, at: "x → 0", to: 1, tex: "sin x / x" },
        e: { f: (n) => (1 + 1 / n) ** n, at: "n → ∞", to: Math.E, tex: "(1 + 1/n)ⁿ" },
        cos: {
          f: (x) => (1 - Math.cos(x)) / (x * x),
          at: "x → 0",
          to: 0.5,
          tex: "(1 − cos x) / x²",
        },
        exp: { f: (x) => (Math.exp(x) - 1) / x, at: "x → 0", to: 1, tex: "(eˣ − 1) / x" },
      };
      const L = limits[fn] ?? limits.sinx;
      const x = fn === "e" ? 10 ** d : 10 ** -d;
      const y = L.f(x);
      return {
        formula: `lim(${L.at}) ${L.tex} = ${fn === "e" ? "e ≈ 2.71828" : num(L.to)}；当前 ${fn === "e" ? "n" : "x"} = ${num(x, 4)}，值 = ${y.toFixed(6)}`,
        readouts: [
          [fn === "e" ? "n" : "x", num(x, 4)],
          ["函数值", y.toFixed(6), true],
          ["与极限相差", Math.abs(y - L.to).toExponential(2)],
        ],
        hint:
          fn === "e"
            ? "n 越大越接近 e，但永远到不了；这是“1^∞”型。"
            : `x 越靠近 0，值越靠近 ${num(L.to)}；在 0 处函数没有定义（空心点），极限只看“靠近”。`,
        x,
        y,
        L,
      };
    },
  },
  derivative: {
    compute: (p) => {
      const fn = String(p.fn);
      const x0 = Number(p.x0);
      const h = Number(p.h);
      const g = CALCULUS_FNS[fn] ?? CALCULUS_FNS.x2;
      const x = clampExplore(x0, g.dom[0] + 0.05, g.dom[1] - 0.05);
      const y = g.f(x);
      const k = g.d(x);
      const hh = Math.max(h, 1e-6);
      const ks = (g.f(x + hh) - y) / hh;
      const b = y - k * x;
      return {
        formula: `f(x) = ${g.tex}，f′(x) = ${g.dtex}，f′(${num(x, 3)}) = ${num(k, 4)}；割线斜率 [f(x₀+Δx) − f(x₀)] / Δx = ${num(ks, 4)}`,
        readouts: [
          ["f(x₀)", num(y, 4)],
          ["切线斜率 f′(x₀)", num(k, 4), true],
          ["割线斜率", num(ks, 4)],
          ["切线方程", `y = ${num(k, 3)}x ${b < 0 ? "−" : "+"} ${num(Math.abs(b), 3)}`],
        ],
        hint: `${h < 0.05 ? "Δx 很小了：割线几乎和切线重合，这就是导数的定义。" : "把 Δx 拖向 0，看割线怎么变成切线。"}${Math.abs(k) < 0.02 ? " f′(x₀) ≈ 0：这里可能是极值点。" : k > 0 ? " f′(x₀) > 0：函数在这里单调递增。" : " f′(x₀) < 0：函数在这里单调递减。"}`,
        x,
        y,
        k,
        ks,
        g,
      };
    },
  },
  integral: {
    compute: (p) => {
      const fn = String(p.fn);
      const a = Number(p.a);
      const b = Number(p.b);
      const n = Number(p.n);
      const method = String(p.method);
      const g = CALCULUS_FNS[fn] ?? CALCULUS_FNS.x2;
      const lo = Math.max(Math.min(a, b), g.dom[0]);
      const hi = Math.min(Math.max(a, b), g.dom[1]);
      const sign = a <= b ? 1 : -1;
      const dx = (hi - lo) / n;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        sum += g.f(lo + dx * (i + (method === "left" ? 0 : method === "right" ? 1 : 0.5))) * dx;
      }
      const exact = (g.F(hi) - g.F(lo)) * sign;
      sum *= sign;
      return {
        formula: `∫ ${num(a)}→${num(b)} ${g.tex} dx = [${g.Ftex}] = ${num(exact, 5)}`,
        readouts: [
          ["黎曼和", num(sum, 5)],
          ["精确值", num(exact, 5), true],
          ["误差", num(Math.abs(sum - exact), 3)],
          ["每段宽 Δx", num(dx, 3)],
        ],
        hint: `${n >= 40 ? "分得越细，矩形面积之和越接近定积分。" : "把 n 拖大：矩形越窄，和越接近精确值。"}${g.f((lo + hi) / 2) < 0 || fn === "sin" || fn === "x3" ? " x 轴下方的面积算负值。" : ""}${a > b ? " 上限小于下限，积分变号。" : ""}`,
        exact,
        sum,
        dx,
        g,
        lo,
        hi,
      };
    },
  },
  ode: {
    compute: (p) => {
      const k = Number(p.k);
      const y0 = Number(p.y0);
      return {
        formula: `dy/dx = ky → 分离变量 dy/y = k dx → y = y(0)·e^(kx) = ${num(y0)}·e^(${num(k)}x)`,
        readouts: [
          ["y(1)", num(y0 * exp(k), 4), true],
          ["y(2)", num(y0 * exp(2 * k), 4)],
          ["性质", k > 0 ? "指数增长" : k < 0 ? "指数衰减" : "常数"],
        ],
        hint: "每个小线段是该点的斜率 ky；解曲线处处沿着线段走。初值不同得到不同的特解，合起来是通解 y = Ce^(kx)。",
      };
    },
  },
  subnet: {
    compute: (p) => {
      const ip = String(p.ip);
      const prefix = Number(p.prefix);
      const n = ip.split(".").reduce((acc, part) => acc * 256 + Number(part), 0);
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      const net = (n & mask) >>> 0;
      const bc = (net | ~mask) >>> 0;
      const dotted = (x: number): string => [24, 16, 8, 0].map((s) => (x >>> s) & 255).join(".");
      const hosts = 2 ** (32 - prefix) - 2;
      return {
        formula: `网络地址 = IP AND 掩码 = ${ip} AND ${dotted(mask)} = ${dotted(net)}`,
        readouts: [
          ["子网掩码", dotted(mask), true],
          ["网络地址", dotted(net), true],
          ["广播地址", dotted(bc)],
          ["可用主机", `${dotted(net + 1)} – ${dotted(bc - 1)}`],
          ["可用主机数", `2^${32 - prefix} − 2 = ${hosts}`, true],
          ["地址块大小", String(2 ** (32 - prefix))],
        ],
        hint: `/${prefix}：前 ${prefix} 位是网络号，后 ${32 - prefix} 位是主机号；主机位全 0 是网络地址、全 1 是广播地址，都不能分给主机。`,
        n,
        mask,
        net,
        broadcast: bc,
        hosts,
      };
    },
  },
});

export type LogicAstNode =
  | { op: "var"; name: string }
  | { op: "const"; value: 0 | 1 }
  | { op: "not" | "and" | "or" | "xor"; args: LogicAstNode[] };

export function evalLogicTree(node: LogicAstNode, env: Record<string, number>): number {
  if (node.op === "var") {
    return env[node.name] ?? 0;
  }
  if (node.op === "const") {
    return node.value;
  }
  if (node.op === "not") {
    return 1 - evalLogicTree(node.args[0], env);
  }
  if (node.op === "and") {
    return node.args.every((a) => evalLogicTree(a, env)) ? 1 : 0;
  }
  if (node.op === "or") {
    return node.args.some((a) => evalLogicTree(a, env)) ? 1 : 0;
  }
  return node.args.reduce((acc, a) => acc ^ evalLogicTree(a, env), 0);
}

export interface TimingLabDefinition {
  device: "counter" | "d" | "t" | "jk" | "rs";
  clocks: number;
  bits?: number;
  direction?: "up" | "down";
}

export interface TimingLabState {
  q0: number;
  inputs: Record<string, number[]>;
}

export function computeTimingWave(def: TimingLabDefinition, state: TimingLabState): number[] {
  const { device, clocks, bits = 3, direction = "up" } = def;
  if (device === "counter") {
    const size = 1 << bits;
    return Array.from({ length: clocks + 1 }, (_, i) =>
      direction === "up" ? i % size : (size - (i % size)) % size,
    );
  }
  const q: number[] = [state.q0];
  for (let i = 0; i < clocks; i++) {
    const p = q[i];
    const x = (name: string): number => state.inputs[name]?.[i] ?? 0;
    if (device === "d") {
      q.push(x("D"));
    } else if (device === "t") {
      q.push(x("T") ? 1 - p : p);
    } else if (device === "jk") {
      const j = x("J");
      const k = x("K");
      q.push(j && k ? 1 - p : j ? 1 : k ? 0 : p);
    } else {
      const s = x("S");
      const r = x("R");
      q.push(s && r ? p : s ? 1 : r ? 0 : p);
    }
  }
  return q;
}

export function fillSequenceTemplate(text: string, seeds: Record<string, number>): string {
  return text.replace(/\{(\w)(?:\+(\d))?\}/g, (_, name: string, add?: string) =>
    String((seeds[name] ?? 0) + Number(add || 0)),
  );
}
