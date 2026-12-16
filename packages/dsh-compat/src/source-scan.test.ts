// Tests the static plugin-source scanner (comments, imports, inject, events, tool registrations).
import { describe, expect, it } from "vitest";
import {
  findEventSubscriptions,
  findInjectDeclarations,
  findModuleReferences,
  findOptionalServiceLookups,
  findToolRegistrations,
  lineOf,
  stripComments,
} from "./source-scan.js";

describe("stripComments", () => {
  it("blanks line and block comments but keeps line breaks and length", () => {
    const src = "a // x\nb /* y\nz */ c";
    const out = stripComments(src);
    expect(out).toHaveLength(src.length);
    expect(out.split("\n")).toHaveLength(3);
    expect(out).not.toContain("x");
    expect(out).not.toContain("y");
    expect(out).toContain("a");
    expect(out).toContain("c");
  });

  it("keeps comment markers that sit inside strings", () => {
    const src = `const u = "http://x"; const t = '/* no */'; const b = \`// no\``;
    expect(stripComments(src)).toBe(src);
  });

  it("respects escaped quotes inside strings", () => {
    const src = `const s = "a\\" // still string"; // gone`;
    const out = stripComments(src);
    expect(out).toContain("// still string");
    expect(out).not.toContain("gone");
  });

  it("tolerates an unterminated block comment", () => {
    expect(stripComments("a /* never closed").trim()).toBe("a");
  });
});

describe("lineOf", () => {
  it("counts newlines before the index, starting at 1", () => {
    expect(lineOf("a\nb\nc", 0)).toBe(1);
    expect(lineOf("a\nb\nc", 2)).toBe(2);
    expect(lineOf("a\nb\nc", 4)).toBe(3);
    expect(lineOf("a\nb", 999)).toBe(2);
  });
});

describe("findModuleReferences", () => {
  it("finds static imports, bare imports and re-exports with lines", () => {
    const refs = findModuleReferences(
      `import a from 'pkg-a'\nimport { b } from "pkg-b"\nimport 'side'\nexport * from "pkg-c"`,
    );
    expect(refs).toEqual([
      { specifier: "pkg-a", kind: "static", line: 1 },
      { specifier: "pkg-b", kind: "static", line: 2 },
      { specifier: "side", kind: "static", line: 3 },
      { specifier: "pkg-c", kind: "static", line: 4 },
    ]);
  });

  it("finds dynamic imports and require calls", () => {
    const refs = findModuleReferences(`const a = await import('dyn')\nconst b = require("req")`);
    expect(refs).toContainEqual({ specifier: "dyn", kind: "dynamic", line: 1 });
    expect(refs).toContainEqual({ specifier: "req", kind: "static", line: 2 });
  });

  it("does not treat require.resolve or member .require() as a load", () => {
    expect(findModuleReferences(`require.resolve('x')`)).toEqual([]);
    expect(findModuleReferences(`obj.require('x')`)).toEqual([]);
  });

  it("ignores non-literal specifiers", () => {
    expect(findModuleReferences(`require(name)\nimport(name)`)).toEqual([]);
  });
});

describe("findInjectDeclarations", () => {
  it("reads the array form as hard requirements", () => {
    expect(findInjectDeclarations(`export const inject = ['tools', "web"]`)).toEqual([
      { services: ["tools", "web"], line: 1, dynamic: false },
    ]);
  });

  it("reads object keys as services, including quoted keys", () => {
    const out = findInjectDeclarations(`inject: { tools: {}, 'web': null, required: [] }`);
    expect(out).toHaveLength(1);
    expect(out[0]?.services).toEqual(["tools", "web", "required"]);
  });

  it("surfaces Cordis 3 style required/optional keys as services", () => {
    const out = findInjectDeclarations(`inject: { required: ['tools'], optional: ['web'] }`);
    expect(out[0]?.services).toEqual(["required", "optional"]);
  });

  it("marks ctx.inject(...) calls as dynamic", () => {
    const out = findInjectDeclarations(`ctx.inject(['fs'], () => {})`);
    expect(out).toEqual([{ services: ["fs"], line: 1, dynamic: true }]);
  });

  it("ignores member access such as foo.inject = [...] and unbalanced literals", () => {
    expect(findInjectDeclarations(`foo.inject = ['tools']`)).toEqual([]);
    expect(findInjectDeclarations(`inject = ['tools'`)).toEqual([]);
  });

  it("is not confused by brackets inside strings", () => {
    const out = findInjectDeclarations(`inject = ['a]b', 'web']`);
    expect(out).toHaveLength(1);
  });
});

describe("findOptionalServiceLookups", () => {
  it("finds ctx.get('name') style lookups", () => {
    const out = findOptionalServiceLookups(
      `const a = ctx.get('web')\nconst b = rootCtx?.get("fs")\nx.get('no')`,
    );
    expect(out).toEqual([
      { service: "web", line: 1 },
      { service: "fs", line: 2 },
    ]);
  });
});

describe("findEventSubscriptions", () => {
  it("finds namespaced host event subscriptions only", () => {
    const out = findEventSubscriptions(
      `ctx.on('agent/start', f)\nctx.once("llm/chunk", f)\nctx.before('tools/execute', f)\nctx.on('ready', f)\nctx.on('Bad/Case', f)`,
    );
    expect(out).toEqual([
      { event: "agent/start", line: 1 },
      { event: "llm/chunk", line: 2 },
      { event: "tools/execute", line: 3 },
    ]);
  });
});

describe("findToolRegistrations", () => {
  it("reads a literal tool name", () => {
    expect(findToolRegistrations(`ctx.tools.register({ name: 'echo', description: 'd' })`)).toEqual(
      [{ kind: "literal", name: "echo", line: 1 }],
    );
  });

  it("flags a name key with a variable value as dynamic", () => {
    const out = findToolRegistrations(`ctx.tools.register({ name: someVar })`);
    expect(out).toEqual([{ kind: "dynamic", name: null, line: 1 }]);
  });

  it("currently reads a template literal name as a literal, interpolation included", () => {
    // Pins existing behavior: the scanner's name regex accepts backticks, so `t-${i}` is not dynamic.
    const out = findToolRegistrations("ctx.tools.register({ name: `t-${i}` })");
    expect(out).toEqual([{ kind: "literal", name: "t-${i}", line: 1 }]);
  });

  it("flags missing name keys and non-object arguments as absent", () => {
    expect(findToolRegistrations(`ctx.tools.register({ description: 'x' })`)[0]?.kind).toBe(
      "absent",
    );
    expect(findToolRegistrations(`ctx.tools.register(defineTool(x))`)[0]?.kind).toBe("absent");
  });

  it("treats an unbalanced call as absent", () => {
    expect(findToolRegistrations(`ctx.tools.register({ name: 'x'`)[0]?.kind).toBe("absent");
  });

  it("reads names through a single-parameter forwarding wrapper", () => {
    const code = [
      "function reg(def) { check(def); ctx.tools.register(def) }",
      "reg({ name: 'one' })",
      "reg({ name: two })",
    ].join("\n");
    const out = findToolRegistrations(code);
    expect(out).toContainEqual({ kind: "literal", name: "one", line: 2 });
    expect(out).toContainEqual({ kind: "dynamic", name: null, line: 3 });
    // the wrapper's own pass-through register(def) is reported as absent, declaration is not a call site
    expect(out.filter((r) => r.line === 1)).toHaveLength(1);
  });

  it("recognizes arrow-function forwarding wrappers", () => {
    const code = "const add = (d) => { ctx.tools.register(d) }\nadd({ name: 'arrow' })";
    expect(findToolRegistrations(code)).toContainEqual({ kind: "literal", name: "arrow", line: 2 });
  });

  it("does not treat transforming wrappers as forwarding", () => {
    const code = "function reg(def) { ctx.tools.register({ ...def }) }\nreg({ name: 'x' })";
    const out = findToolRegistrations(code);
    expect(out.some((r) => r.line === 2)).toBe(false);
  });
});
