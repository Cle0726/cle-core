// Derive the editor palette from the active shell's variables. Each mount owns
// its own theme signature; an unchanged palette does not reset Monaco.
export function createWorkbenchTheme(root) {
  function cssColor(value, fallback) {
    const probe = document.createElement("span");
    probe.style.color = value;
    // CSSOM already canonicalizes literal sRGB colors on a detached element.
    // Appending one span per token during a mode switch forced the entire
    // conversation to recalculate styles between each read. Keep the original
    // computed-style path for inherited, relative and unresolved colors.
    let c = probe.style.color;
    if (!/^rgba?\([\d.,\s]+\)$/.test(c)) {
      probe.style.display = "none";
      document.body.append(probe);
      c = getComputedStyle(probe).color;
      probe.remove();
    }
    const m = c.match(/rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/);
    if (!m) {
      return fallback;
    }
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: m[4] == null ? 1 : Number(m[4]),
    };
  }
  const hex = (c, a) =>
    "#" +
    [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("") +
    (a == null
      ? ""
      : Math.round(a * 255)
          .toString(16)
          .padStart(2, "0"));
  const mix = (a, b, t) => ({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
  const luma = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  const contrast = (a, b) => {
      const l = (c) =>
        [c.r, c.g, c.b]
          .map((value) => {
            const v = value / 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          })
          .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const [x, y] = [l(a), l(b)].toSorted((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    },
    reach = (from, to, bg, min) => {
      for (let t = 0; t < 1; t += 0.05) {
        const c = mix(from, to, t);
        if (contrast(c, bg) >= min) {
          return c;
        }
      }
      return to;
    }; // reach：从 from 往 to 挪到对 bg 够 min:1 为止（行号按固定比例日间只有 1.7~2.1:1）
  // C.le. 主题：底色、强调色取当前模式的 CSS 变量；语法色固定一套碧琪粉 + C.le. 蓝。
  function themeColors() {
    const style = getComputedStyle(document.documentElement);
    const v = (name) => style.getPropertyValue(name).trim();
    const elevated = cssColor(v("--bg-elevated") || "#2a2030", { r: 42, g: 32, b: 48, a: 1 });
    const text = cssColor(v("--text") || "#efe5ea", { r: 239, g: 229, b: 234, a: 1 });
    const accent = cssColor(v("--accent") || "#ff7aa2", { r: 255, g: 122, b: 162, a: 1 });
    const cle = cssColor(v("--cle-accent") || "#62b4ff", { r: 98, g: 180, b: 255, a: 1 });
    const dark = luma(elevated) < 0.5;
    const bg = dark
      ? mix(elevated, { r: 12, g: 8, b: 14 }, 0.38)
      : mix(elevated, { r: 255, g: 255, b: 255 }, 0.55);
    return {
      dark,
      bg,
      text,
      accent,
      cle,
      muted: mix(bg, text, 0.48),
      faint: mix(bg, text, 0.12),
      line: mix(bg, text, 0.07),
      widget: mix(
        bg,
        dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 },
        dark ? 0.05 : 0.025,
      ),
    };
  }
  function applyCardColors() {
    const c = themeColors();
    const color = hex(c.bg);
    if (root.style.getPropertyValue("--wb-editor") !== color) {
      root.style.setProperty("--wb-editor", color);
    }
    root.classList.toggle("is-light", !c.dark);
    return c;
  }
  let editorThemeSignature = "";
  function applyTheme() {
    const c = applyCardColors();
    const m = window.monaco;
    if (!m) {
      return;
    }
    const signature = JSON.stringify(c);
    if (signature === editorThemeSignature) {
      return;
    }
    editorThemeSignature = signature;

    const tok = c.dark
      ? {
          comment: "8d7c87",
          keyword: hex(c.accent).slice(1),
          type: "c8a8ff",
          fn: hex(c.cle).slice(1),
          string: "8fdcc0",
          number: "f6c76f",
          regexp: "ff9e7a",
          property: "ffc4d8",
          variable: hex(c.text).slice(1),
          tag: hex(c.accent).slice(1),
          attr: "c8a8ff",
          delim: "b5a3ae",
          constant: "f6c76f",
          invalid: "ff6b6b",
        }
      : {
          comment: "9a8792",
          keyword: "d6336c",
          type: "7048e8",
          fn: "1c6fd1",
          string: "0b8a6f",
          number: "c2410c",
          regexp: "b45309",
          property: "a8326a",
          variable: hex(c.text).slice(1),
          tag: "d6336c",
          attr: "7048e8",
          delim: "7d6b75",
          constant: "c2410c",
          invalid: "e03131",
        };
    m.editor.defineTheme("cle", {
      base: c.dark ? "vs-dark" : "vs",
      inherit: true,
      rules: [
        { token: "", foreground: tok.variable },
        { token: "comment", foreground: tok.comment, fontStyle: "italic" },
        { token: "keyword", foreground: tok.keyword },
        { token: "keyword.control", foreground: tok.keyword },
        { token: "storage", foreground: tok.keyword },
        { token: "type", foreground: tok.type },
        { token: "type.identifier", foreground: tok.type },
        { token: "class", foreground: tok.type },
        { token: "identifier.function", foreground: tok.fn },
        { token: "function", foreground: tok.fn },
        { token: "predefined", foreground: tok.fn },
        { token: "string", foreground: tok.string },
        { token: "string.escape", foreground: tok.regexp },
        { token: "regexp", foreground: tok.regexp },
        { token: "number", foreground: tok.number },
        { token: "constant", foreground: tok.constant },
        { token: "tag", foreground: tok.tag },
        { token: "metatag", foreground: tok.tag },
        { token: "attribute.name", foreground: tok.attr },
        { token: "attribute.value", foreground: tok.string },
        { token: "delimiter", foreground: tok.delim },
        { token: "operator", foreground: tok.delim },
        { token: "variable", foreground: tok.variable },
        { token: "variable.predefined", foreground: tok.property },
        { token: "key", foreground: tok.property },
        { token: "string.key.json", foreground: tok.property },
        { token: "emphasis", fontStyle: "italic" },
        { token: "strong", fontStyle: "bold" },
        { token: "keyword.md", foreground: tok.keyword },
        { token: "string.link", foreground: tok.fn },
        { token: "invalid", foreground: tok.invalid },
      ],
      colors: {
        "editor.background": hex(c.bg),
        "editor.foreground": hex(c.text),
        "editorCursor.foreground": hex(c.accent),
        "editor.lineHighlightBackground": hex(c.accent, c.dark ? 0.06 : 0.05),
        "editor.lineHighlightBorder": "#00000000",
        "editor.selectionBackground": hex(c.accent, c.dark ? 0.28 : 0.22),
        "editor.inactiveSelectionBackground": hex(c.accent, 0.12),
        "editor.selectionHighlightBackground": hex(c.cle, 0.14),
        "editor.wordHighlightBackground": hex(c.cle, 0.12),
        "editor.wordHighlightStrongBackground": hex(c.cle, 0.2),
        "editor.findMatchBackground": hex(c.cle, 0.42),
        "editor.findMatchHighlightBackground": hex(c.cle, 0.2),
        "editorLineNumber.foreground": hex(reach(c.muted, c.text, c.bg, 4.6)),
        "editorLineNumber.activeForeground": hex(
          reach(c.accent, c.text, mix(c.bg, c.accent, c.dark ? 0.06 : 0.05), 4.6),
        ),
        "editorIndentGuide.background1": hex(c.faint),
        "editorIndentGuide.activeBackground1": hex(c.muted, 0.6),
        "editorWhitespace.foreground": hex(c.faint),
        "editorRuler.foreground": hex(c.faint),
        "editorBracketMatch.background": hex(c.cle, 0.18),
        "editorBracketMatch.border": hex(c.cle, 0.6),
        "editorGutter.background": hex(c.bg),
        "editorWidget.background": hex(c.widget),
        "editorWidget.border": hex(c.faint),
        "editorSuggestWidget.background": hex(c.widget),
        "editorSuggestWidget.selectedBackground": hex(c.accent, 0.18),
        "editorSuggestWidget.highlightForeground": hex(c.accent),
        "editorHoverWidget.background": hex(c.widget),
        "editorHoverWidget.border": hex(c.faint),
        "quickInput.background": hex(c.widget),
        "list.activeSelectionBackground": hex(c.accent, 0.2),
        "list.hoverBackground": hex(c.text, 0.05),
        "list.highlightForeground": hex(c.accent),
        focusBorder: hex(c.accent, 0.55),
        "input.background": hex(c.line),
        "input.border": hex(c.faint),
        "scrollbarSlider.background": hex(c.text, 0.1),
        "scrollbarSlider.hoverBackground": hex(c.text, 0.18),
        "scrollbarSlider.activeBackground": hex(c.accent, 0.35),
        "minimap.background": hex(c.bg),
        "minimapSlider.background": hex(c.text, 0.07),
        "diffEditor.insertedTextBackground": c.dark ? "#3ccfa233" : "#0ca67826",
        "diffEditor.removedTextBackground": c.dark ? "#ff6b8147" : "#e5394c33", // 删除固定用红（B15：取 --accent 时 Metre 是钴蓝，像选区不像删除）
        "diffEditor.insertedLineBackground": c.dark ? "#3ccfa214" : "#0ca67812",
        "diffEditor.removedLineBackground": c.dark ? "#ff6b811f" : "#e5394c14",
        "editorOverviewRuler.border": "#00000000",
        "editorError.foreground": "#ff6b81",
        "editorWarning.foreground": "#f6c76f",
        "editorInfo.foreground": hex(c.cle),
        "peekViewEditor.background": hex(c.widget),
        "peekViewResult.background": hex(c.widget),
        "peekView.border": hex(c.accent, 0.6),
      },
    });
    m.editor.setTheme("cle");
  }

  return { applyTheme, applyCardColors, themeColors };
}
