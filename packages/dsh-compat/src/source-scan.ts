// Lightweight static reading of plugin JavaScript. Nothing here executes
// plugin code: install previews must be produced before the user consents.

/** Replace comments with spaces (keeping line breaks) while respecting quotes. */
export function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < source.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export type ModuleReference = {
  specifier: string;
  /** `static` covers `import ... from`, `export ... from` and `require()`. */
  kind: "static" | "dynamic";
  line: number;
};

const STATIC_IMPORT = /\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?(['"])([^'"\n]+)\1/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g;
const REQUIRE_CALL = /\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g;
const REQUIRE_RESOLVE = /\brequire\.resolve\s*\(/g;

export function lineOf(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

export function findModuleReferences(code: string): ModuleReference[] {
  const refs: ModuleReference[] = [];
  const resolveCalls = new Set<number>();
  for (const match of code.matchAll(REQUIRE_RESOLVE)) {
    resolveCalls.add(match.index ?? -1);
  }
  for (const match of code.matchAll(STATIC_IMPORT)) {
    refs.push({ specifier: match[2], kind: "static", line: lineOf(code, match.index ?? 0) });
  }
  for (const match of code.matchAll(DYNAMIC_IMPORT)) {
    refs.push({ specifier: match[2], kind: "dynamic", line: lineOf(code, match.index ?? 0) });
  }
  for (const match of code.matchAll(REQUIRE_CALL)) {
    const index = match.index ?? 0;
    // `require.resolve('x')` only locates a package; it does not load it.
    if (code.slice(Math.max(0, index - 1), index) === ".") {
      continue;
    }
    if (resolveCalls.has(index)) {
      continue;
    }
    refs.push({ specifier: match[2], kind: "static", line: lineOf(code, index) });
  }
  return refs;
}

/** Read a bracketed literal starting at `start` (which must be `[` or `{`). */
function readBalanced(code: string, start: number): string | undefined {
  const open = code[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
    } else if (ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === "]" || ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return ch === close ? code.slice(start, i + 1) : undefined;
      }
    }
  }
  return undefined;
}

function stringsIn(literal: string): string[] {
  return [...literal.matchAll(/(['"`])([A-Za-z_$][\w$-]*)\1/g)].map((m) => m[2]);
}

/** Top-level keys of an object literal such as `{ tools: {}, 'web': null }`. */
function topLevelKeys(literal: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let segmentStart = 1;
  const flush = (end: number) => {
    const segment = literal.slice(segmentStart, end);
    const match = /^\s*(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))\s*(?::|,|$)/.exec(segment);
    if (match) {
      keys.push(match[2] ?? match[3]);
    }
  };
  for (let i = 1; i < literal.length - 1; i += 1) {
    const ch = literal[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
    } else if (ch === "[" || ch === "{" || ch === "(") {
      depth += 1;
    } else if (ch === "]" || ch === "}" || ch === ")") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      flush(i);
      segmentStart = i + 1;
    }
  }
  flush(literal.length - 1);
  return keys;
}

export type InjectDeclaration = { services: string[]; line: number; dynamic: boolean };

const INJECT_DECLARATION = /(^|[^.\w$])inject\s*[:=]\s*([[{])/g;
const INJECT_CALL = /\.inject\s*\(\s*([[{])/g;

/**
 * Array form lists service names; object form maps service name to intercept
 * config. Cordis 4 (the pinned dsh) treats every object key as a required
 * service, so Cordis 3 style `{ required, optional }` objects surface as the
 * unknown services "required" / "optional" and are refused, as dsh would hang.
 */
function parseInjectLiteral(literal: string): string[] {
  return literal.startsWith("[") ? stringsIn(literal) : topLevelKeys(literal);
}

/**
 * Find `inject = [...]` / `inject: {...}` declarations (hard requirements) and
 * `ctx.inject([...], cb)` calls (only run when the services exist).
 */
export function findInjectDeclarations(code: string): InjectDeclaration[] {
  const found: InjectDeclaration[] = [];
  for (const match of code.matchAll(INJECT_DECLARATION)) {
    const start = (match.index ?? 0) + match[0].length - 1;
    const literal = readBalanced(code, start);
    if (literal) {
      found.push({
        services: parseInjectLiteral(literal),
        line: lineOf(code, start),
        dynamic: false,
      });
    }
  }
  for (const match of code.matchAll(INJECT_CALL)) {
    const start = (match.index ?? 0) + match[0].length - 1;
    const literal = readBalanced(code, start);
    if (literal) {
      found.push({
        services: parseInjectLiteral(literal),
        line: lineOf(code, start),
        dynamic: true,
      });
    }
  }
  return found;
}

/** `ctx.get('name')` style optional service lookups. */
export function findOptionalServiceLookups(code: string): Array<{ service: string; line: number }> {
  const found: Array<{ service: string; line: number }> = [];
  for (const match of code.matchAll(
    /\b(?:ctx|context|root|[A-Za-z_$][\w$]*Ctx)\s*\??\.\s*get\s*\(\s*(['"])([A-Za-z_$][\w$]*)\1\s*\)/g,
  )) {
    found.push({ service: match[2], line: lineOf(code, match.index ?? 0) });
  }
  return found;
}

/** `ctx.on('ns/event', ...)` host event subscriptions. */
export function findEventSubscriptions(code: string): Array<{ event: string; line: number }> {
  const found: Array<{ event: string; line: number }> = [];
  for (const match of code.matchAll(
    /\.(?:on|once|before|after)\s*\(\s*(['"])([a-z][\w-]*\/[\w/-]+)\1/g,
  )) {
    found.push({ event: match[2], line: lineOf(code, match.index ?? 0) });
  }
  return found;
}

/** Read a balanced `(...)` call-argument list starting at `start` (which must be `(`). */
function readBalancedParen(code: string, start: number): string | undefined {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return code.slice(start, i + 1);
      }
    }
  }
  return undefined;
}

const TOOL_NAME_FIELD = /\bname\s*:\s*(['"`])([^'"`]+)\1/;
const NAME_KEY_PRESENT = /(?:^|[{,]\s*)(?:(['"])name\1|name)\s*:/;

export type ToolRegistration = {
  /**
   * `"literal"` — name read as a plain string.
   * `"dynamic"` — a `name:` key is there but its value isn't a string
   * literal (a variable, a call, a template with interpolation, …):
   * the real name cannot be known without running the plugin.
   * `"absent"` — no `name:` key found at all (an unbalanced call this
   * scan gave up on counts as absent too, same as a missing key).
   */
  kind: "literal" | "dynamic" | "absent";
  name: string | null;
  line: number;
};

/**
 * `ctx.tools.register(...)` call sites. Plugin code is never run to get
 * this; it is read the same way as everything else in this module.
 */
export function findToolRegistrations(code: string): ToolRegistration[] {
  const found: ToolRegistration[] = [];
  for (const match of code.matchAll(/\.tools\s*\.\s*register\s*\(/g)) {
    const line = lineOf(code, match.index ?? 0);
    const openIndex = (match.index ?? 0) + match[0].length - 1;
    const argText = readBalancedParen(code, openIndex);
    if (!argText) {
      found.push({ kind: "absent", name: null, line });
      continue;
    }
    const nameMatch = TOOL_NAME_FIELD.exec(argText);
    if (nameMatch) {
      found.push({ kind: "literal", name: nameMatch[2], line });
    } else if (NAME_KEY_PRESENT.test(argText)) {
      found.push({ kind: "dynamic", name: null, line });
    } else {
      found.push({ kind: "absent", name: null, line });
    }
  }
  return found;
}
