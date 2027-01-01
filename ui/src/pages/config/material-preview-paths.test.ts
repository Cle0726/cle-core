// K6-18 settings family: pure helpers ported from laolao-material-preview.js.
import { describe, expect, it } from "vitest";
import {
  clampSize,
  deliveryType,
  extensionOf,
  isAbsolute,
  nextRequestId,
  normalizePath,
  pathFromText,
  previewBounds,
  previewKind,
  resolveRelativeFileCandidates,
  revealLabel,
  sizeLabel,
  targetFromPath,
  typeLabel,
} from "./material-preview-paths.ts";

describe("extension and kind", () => {
  it("extracts a lowercase extension ignoring query/hash", () => {
    expect(extensionOf("Report.PDF?x=1")).toBe("pdf");
    expect(extensionOf("no-ext")).toBe("");
  });

  it("maps extensions to preview kinds", () => {
    expect(previewKind("a.pdf")).toBe("pdf");
    expect(previewKind("a.DOCX")).toBe("word");
    expect(previewKind("a.XLSX")).toBe("sheet");
    expect(previewKind("a.PPTX")).toBe("slides");
    expect(previewKind("a.xlsm")).toBe("external");
    expect(typeLabel("word")).toBe("Word 正文");
    expect(typeLabel("sheet")).toBe("表格");
    expect(typeLabel("slides")).toBe("演示文稿");
    expect(previewKind("a.JPG")).toBe("image");
    expect(previewKind("a.mp4")).toBe("video");
    expect(previewKind("a.txt")).toBe("text");
    expect(previewKind("a.unknown")).toBe("external");
  });

  it("labels delivery types and media kinds", () => {
    expect(deliveryType("slides.pptx", "external")).toBe("演示文稿");
    expect(deliveryType("notes.md", "text")).toBe("文本");
    expect(typeLabel("unknown")).toBe("文件");
    expect(revealLabel("Windows NT")).toBe("在文件夹中显示");
    expect(revealLabel("Macintosh")).toBe("在访达中显示");
  });
});

describe("absolute paths", () => {
  it("accepts POSIX, Windows drives and home paths only", () => {
    expect(isAbsolute("/tmp/a")).toBe(true);
    expect(isAbsolute("C:\\Users\\a")).toBe(true);
    expect(isAbsolute("~/a")).toBe(false); // handled by normalizePath's home-relative branch
    expect(isAbsolute("./a")).toBe(false);
    expect(isAbsolute("/settings/page")).toBe(true);
  });

  it("normalizes quotes and trailing punctuation", () => {
    expect(normalizePath('  "/tmp/报告.pdf"  ')).toBe("/tmp/报告.pdf");
    expect(normalizePath("/tmp/a.txt。")).toBe("/tmp/a.txt");
    expect(normalizePath("relative/path")).toBeNull();
    expect(normalizePath("~/notes.md")).toBe("~/notes.md");
  });

  it("builds a target with display name and kind", () => {
    expect(targetFromPath("/tmp/a.PDF")).toEqual({
      path: "/tmp/a.PDF",
      name: "a.PDF",
      kind: "pdf",
    });
    expect(targetFromPath("nope")).toBeNull();
  });

  it("finds an embedded path in a text bubble", () => {
    // The injection's regex greedily takes the rest of the line; trailing prose
    // is only trimmed when it ends in punctuation, so mirror that behavior.
    expect(pathFromText("see /Users/me/file.txt.")).toBe("/Users/me/file.txt");
    expect(pathFromText("see /Volumes/w w w/技能大赛/report.js。")).toBe(
      "/Volumes/w w w/技能大赛/report.js",
    );
    expect(pathFromText("`~/x.md`")).toBe("~/x.md");
    expect(pathFromText("nothing here")).toBeNull();
  });

  it("resolves relative paths against bound project roots including duplicated folder prefixes", () => {
    expect(
      resolveRelativeFileCandidates("三维实训台/report.js", ["/Volumes/w w w/技能大赛"]).map(
        (target) => target.path,
      ),
    ).toEqual(["/Volumes/w w w/技能大赛/三维实训台/report.js"]);

    expect(
      resolveRelativeFileCandidates("技能大赛/备赛记录/T6汇报讲稿_优化版v2.md", [
        "/Volumes/w w w/技能大赛",
      ]).map((target) => target.path),
    ).toEqual([
      "/Volumes/w w w/技能大赛/技能大赛/备赛记录/T6汇报讲稿_优化版v2.md",
      "/Volumes/w w w/技能大赛/备赛记录/T6汇报讲稿_优化版v2.md",
    ]);

    expect(resolveRelativeFileCandidates("../etc/passwd", ["/Volumes/w w w/技能大赛"])).toEqual([]);
  });
});

describe("panel sizing", () => {
  it("clamps to the minimum when the value is invalid", () => {
    expect(clampSize(100, 280, 900)).toBe(280);
    expect(clampSize(500, 280, 900)).toBe(500);
    expect(clampSize("x", 280, 900)).toBe(280);
    expect(clampSize(1000, 280, 900)).toBe(900);
  });

  it("leaves room for the margin with sane floors", () => {
    expect(previewBounds(1440, 900)).toEqual({ maxWidth: 1408, maxHeight: 868 });
    expect(previewBounds(200, 200)).toEqual({ maxWidth: 280, maxHeight: 240 });
  });
});

describe("formatting", () => {
  it("uses the injection's own size units", () => {
    expect(sizeLabel(0)).toBe("0 字节");
    expect(sizeLabel(1023)).toBe("1023 字节");
    expect(sizeLabel(1024)).toBe("1.0 千字节");
    expect(sizeLabel(10240)).toBe("10 千字节");
    expect(sizeLabel(1048576)).toBe("1.0 兆字节");
    expect(sizeLabel(1073741824)).toBe("1.0 吉字节");
    expect(sizeLabel(-1)).toBe("");
  });

  it("mints a stable request id shape", () => {
    expect(nextRequestId(1000, 1)).toBe(`material-${(1000).toString(36)}-1`);
  });
});
