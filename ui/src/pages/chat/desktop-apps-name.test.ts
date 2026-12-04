import { describe, expect, it } from "vitest";
import {
  appNameForArtifact,
  appRowNote,
  iconColorForName,
  iconGlyphForName,
  selectPermissions,
} from "./desktop-apps-name.ts";

describe("K6-15a desktop apps pure helpers", () => {
  it("derives the app name from the artifact title, stripping .html/.htm and trimming", () => {
    expect(appNameForArtifact({ title: "我的作品.html" })).toBe("我的作品");
    expect(appNameForArtifact({ title: "x.htm" })).toBe("x");
    // The injection strips the extension before trimming, so trailing spaces
    // keep the suffix; the port must preserve that exact behavior.
    expect(appNameForArtifact({ title: "  Game.HTM  " })).toBe("Game.HTM");
    expect(appNameForArtifact({ title: "   " })).toBe("作品");
    expect(appNameForArtifact({})).toBe("作品");
  });

  it("picks a stable color from the name hash, same name every time, different names can differ", () => {
    const colors = ["#F26BA8", "#8E7CF0", "#4FB3E8", "#F2A65A", "#5BC79A", "#E8697A"];
    for (const name of ["作品", "Game", "碧琪", "A", ""]) {
      const first = iconColorForName(name);
      expect(colors).toContain(first);
      expect(iconColorForName(name)).toBe(first);
    }
    expect(iconColorForName("作品")).not.toBe(iconColorForName("Game"));
  });

  it("uses the first code point of the name as the icon glyph, uppercased for latin", () => {
    expect(iconGlyphForName("Game")).toBe("G");
    expect(iconGlyphForName("作品")).toBe("作");
    expect(iconGlyphForName("")).toBe("★");
  });

  it("collects checked network origins and the files flag, ignoring the __files__ marker", () => {
    expect(
      selectPermissions([
        ["https://a.example", "https://a.example"],
        ["https://b.example", "https://b.example"],
        ["读你选的文件", "__files__"],
      ]),
    ).toEqual({ network: ["https://a.example", "https://b.example"], files: true });
    expect(
      selectPermissions([
        ["https://a.example", "https://a.example"],
        ["读你选的文件", "__files__"],
      ]),
    ).toEqual({ network: ["https://a.example"], files: true });
    expect(selectPermissions([["https://a.example", "https://a.example"]])).toEqual({
      network: ["https://a.example"],
      files: false,
    });
    expect(selectPermissions([])).toEqual({ network: [], files: false });
  });

  it("formats the settings row note for current and outdated versions", () => {
    const current = { name: "作品", version: 2, latest: 2, network: [], files: false };
    expect(appRowNote(current)).toBe("第 2 版 · 不联网");
    expect(appRowNote({ ...current, network: ["https://a", "https://b"], files: true })).toBe(
      "第 2 版 · 可以联网（2 个地址） · 能读文件",
    );
    expect(appRowNote({ ...current, latest: 3 })).toBe("作品有新版本（第 3 版），装的是第 2 版");
  });
});
