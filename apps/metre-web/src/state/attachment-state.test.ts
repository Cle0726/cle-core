import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_KIND_LABEL,
  INITIAL_ATTACHMENT_MODEL,
  MAX_ATTACHMENT_COUNT,
  MAX_FILE_SIZE_BYTES,
  addAttachments,
  classifyAttachment,
  clearAttachments,
  removeAttachment,
  sanitizeDisplayName,
  type AttachmentFile,
  type AttachmentModel,
} from "./attachment-state.js";

function file(partial: Partial<AttachmentFile> & { id: string; name: string }): AttachmentFile {
  return { size: 100, ...partial };
}

describe("classifyAttachment", () => {
  it("classifies known image extensions", () => {
    expect(classifyAttachment(file({ id: "1", name: "photo.PNG" }))).toBe("image");
    expect(classifyAttachment(file({ id: "2", name: "icon.svg" }))).toBe("image");
  });

  it("classifies known code extensions", () => {
    expect(classifyAttachment(file({ id: "1", name: "index.ts" }))).toBe("code");
    expect(classifyAttachment(file({ id: "2", name: "main.PY" }))).toBe("code");
  });

  it("classifies known document extensions", () => {
    expect(classifyAttachment(file({ id: "1", name: "report.pdf" }))).toBe("document");
    expect(classifyAttachment(file({ id: "2", name: "notes.md" }))).toBe("document");
  });

  it("falls back to unknown for unrecognized or missing extensions", () => {
    expect(classifyAttachment(file({ id: "1", name: "archive.zip" }))).toBe("unknown");
    expect(classifyAttachment(file({ id: "2", name: "README" }))).toBe("unknown");
    expect(classifyAttachment(file({ id: "3", name: "trailing." }))).toBe("unknown");
    expect(classifyAttachment(file({ id: "4", name: ".gitignore" }))).toBe("unknown");
  });

  it("every AttachmentKind has a Chinese label", () => {
    expect(Object.keys(ATTACHMENT_KIND_LABEL).toSorted()).toEqual(
      ["code", "document", "image", "unknown"].toSorted(),
    );
  });
});

describe("sanitizeDisplayName", () => {
  it("passes through an ordinary filename unchanged", () => {
    expect(sanitizeDisplayName("report.pdf")).toBe("report.pdf");
  });

  it("strips a posix path down to the final segment", () => {
    expect(sanitizeDisplayName("../../etc/passwd")).toBe("passwd");
  });

  it("strips a windows path down to the final segment", () => {
    expect(sanitizeDisplayName("C:\\Users\\me\\secret.txt")).toBe("secret.txt");
  });

  it("strips control characters", () => {
    expect(sanitizeDisplayName("a\u0007b\u001fc.txt")).toBe("abc.txt");
  });

  it("falls back to a placeholder when nothing printable survives", () => {
    expect(sanitizeDisplayName("\u0000\u0001")).toBe("未命名文件");
    expect(sanitizeDisplayName("   ")).toBe("未命名文件");
  });
});

describe("addAttachments", () => {
  it("accepts a well-formed file and classifies + sanitizes it", () => {
    const result = addAttachments(INITIAL_ATTACHMENT_MODEL, [
      file({ id: "1", name: "../sneaky/photo.png", size: 1000 }),
    ]);
    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]).toMatchObject({ kind: "image", displayName: "photo.png" });
    expect(result.model.entries).toHaveLength(1);
  });

  it("rejects a file over the size cap with an explicit reason, without mutating the model", () => {
    const big = file({ id: "1", name: "big.pdf", size: MAX_FILE_SIZE_BYTES + 1 });
    const result = addAttachments(INITIAL_ATTACHMENT_MODEL, [big]);
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.reason).toContain("过大");
    expect(result.model).toBe(INITIAL_ATTACHMENT_MODEL);
  });

  it("accepts a file exactly at the size cap", () => {
    const exact = file({ id: "1", name: "exact.pdf", size: MAX_FILE_SIZE_BYTES });
    const result = addAttachments(INITIAL_ATTACHMENT_MODEL, [exact]);
    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(1);
  });

  it("rejects files once the total-count cap is reached, across existing and incoming", () => {
    const full: AttachmentModel = {
      entries: Array.from({ length: MAX_ATTACHMENT_COUNT }, (_, i) => ({
        file: file({ id: `existing-${i}`, name: `f${i}.txt` }),
        kind: "document" as const,
        displayName: `f${i}.txt`,
      })),
    };
    const result = addAttachments(full, [file({ id: "new", name: "new.txt" })]);
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.reason).toContain(`${MAX_ATTACHMENT_COUNT}`);
    expect(result.model).toBe(full);
  });

  it("accepts files up to exactly the count cap and rejects the one that would exceed it, in the same batch", () => {
    const batch = Array.from({ length: MAX_ATTACHMENT_COUNT + 2 }, (_, i) =>
      file({ id: `b${i}`, name: `b${i}.txt` }),
    );
    const result = addAttachments(INITIAL_ATTACHMENT_MODEL, batch);
    expect(result.accepted).toHaveLength(MAX_ATTACHMENT_COUNT);
    expect(result.rejected).toHaveLength(2);
    expect(result.model.entries).toHaveLength(MAX_ATTACHMENT_COUNT);
  });

  it("rejects a duplicate of an already-present file by name+size, with an explicit reason", () => {
    const existing: AttachmentModel = {
      entries: [
        {
          file: file({ id: "orig", name: "dup.txt", size: 50 }),
          kind: "document",
          displayName: "dup.txt",
        },
      ],
    };
    const result = addAttachments(existing, [file({ id: "again", name: "dup.txt", size: 50 })]);
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.reason).toContain("已添加过");
  });

  it("does not treat same name with a different size as a duplicate", () => {
    const existing: AttachmentModel = {
      entries: [
        {
          file: file({ id: "orig", name: "same.txt", size: 50 }),
          kind: "document",
          displayName: "same.txt",
        },
      ],
    };
    const result = addAttachments(existing, [file({ id: "diff", name: "same.txt", size: 999 })]);
    expect(result.accepted).toHaveLength(1);
    expect(result.rejected).toEqual([]);
  });

  it("rejects the later occurrence when a batch contains an internal duplicate", () => {
    const result = addAttachments(INITIAL_ATTACHMENT_MODEL, [
      file({ id: "a", name: "same.txt", size: 10 }),
      file({ id: "b", name: "same.txt", size: 10 }),
    ]);
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]!.file.id).toBe("a");
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.file.id).toBe("b");
  });

  it("returns the same model reference when nothing was accepted", () => {
    const result = addAttachments(INITIAL_ATTACHMENT_MODEL, [
      file({ id: "1", name: "big.pdf", size: MAX_FILE_SIZE_BYTES + 1 }),
    ]);
    expect(result.model).toBe(INITIAL_ATTACHMENT_MODEL);
  });

  it("is a no-op on an empty file list", () => {
    const result = addAttachments(INITIAL_ATTACHMENT_MODEL, []);
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([]);
    expect(result.model).toBe(INITIAL_ATTACHMENT_MODEL);
  });
});

describe("removeAttachment", () => {
  it("removes the entry with the matching id", () => {
    const model: AttachmentModel = {
      entries: [
        { file: file({ id: "1", name: "a.txt" }), kind: "document", displayName: "a.txt" },
        { file: file({ id: "2", name: "b.txt" }), kind: "document", displayName: "b.txt" },
      ],
    };
    const next = removeAttachment(model, "1");
    expect(next.entries).toHaveLength(1);
    expect(next.entries[0]!.file.id).toBe("2");
  });

  it("returns the same model reference when the id is not present", () => {
    const model: AttachmentModel = {
      entries: [{ file: file({ id: "1", name: "a.txt" }), kind: "document", displayName: "a.txt" }],
    };
    expect(removeAttachment(model, "missing")).toBe(model);
  });
});

describe("clearAttachments", () => {
  it("empties a non-empty model", () => {
    const model: AttachmentModel = {
      entries: [{ file: file({ id: "1", name: "a.txt" }), kind: "document", displayName: "a.txt" }],
    };
    expect(clearAttachments(model).entries).toEqual([]);
  });

  it("returns the same model reference when already empty", () => {
    expect(clearAttachments(INITIAL_ATTACHMENT_MODEL)).toBe(INITIAL_ATTACHMENT_MODEL);
  });
});

it.each([true, false])("rejects conflicting attachment IDs before removal (same batch: %s)", (sameBatch) => {
  const first = file({ id: "shared", name: "first.txt", size: 1 });
  const second = file({ id: "shared", name: "second.txt", size: 2 });
  const initial = sameBatch ? INITIAL_ATTACHMENT_MODEL : addAttachments(INITIAL_ATTACHMENT_MODEL, [first]).model;
  const result = addAttachments(initial, sameBatch ? [first, second] : [second]);
  expect(result.model.entries.map((entry) => entry.file)).toEqual([first]);
  expect(result.rejected).toEqual([{ file: second, reason: expect.stringContaining("标识") }]);
});

it("keeps file extensions in logical order without altering the source file", () => {
  const name = "ملف\u202egnp\u202c\u2066.\u2069txt";
  const source = file({ id: "a", name });
  const result = addAttachments(INITIAL_ATTACHMENT_MODEL, [source]);
  expect(result.accepted[0]?.displayName).toBe("ملفgnp.txt");
  expect(result.accepted[0]?.file.name).toBe(name);
});

it("removes line separators and directional marks while preserving emoji joiners", () => {
  expect(sanitizeDisplayName("👩‍💻\u0085x\u2028y\u2029z.md")).toBe("👩‍💻xyz.md");
  expect(sanitizeDisplayName("\u061c\u200e\u200f")).toBe("未命名文件");
});
