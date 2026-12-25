import { describe, expect, it } from "vitest";
import { listPinkiePatchTests } from "../../scripts/list-pinkie-patch-tests.mjs";

describe("listPinkiePatchTests", () => {
  it("collects every test file named in the patch registry once", () => {
    const patches = [
      { name: "a", test: "src/a.test.ts > C.le. one" },
      { name: "b", test: "ui/src/b.test.ts (early echo, retry); src/a.test.ts > two" },
      { name: "c", test: ["ui/src/c.node.test.ts", "describe name only"] },
    ];
    expect(listPinkiePatchTests(patches, () => true)).toEqual([
      "src/a.test.ts",
      "ui/src/b.test.ts",
      "ui/src/c.node.test.ts",
    ]);
  });

  it("fails when a registered test file is gone", () => {
    expect(() =>
      listPinkiePatchTests([{ name: "a", test: "src/gone.test.ts" }], () => false),
    ).toThrow("src/gone.test.ts");
  });

  it("fails when a patch names no test file at all", () => {
    expect(() => listPinkiePatchTests([{ name: "bare", test: "" }], () => true)).toThrow("bare");
  });
});
