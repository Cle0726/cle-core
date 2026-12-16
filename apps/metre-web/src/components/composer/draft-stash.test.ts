import { describe, expect, it } from "vitest";
import {
  DRAFT_STASH_STORAGE_PREFIX,
  MAX_DRAFT_STASH,
  clipDraft,
  loadDraftStash,
  pushDraftStash,
  removeDraftStash,
  saveDraftStash,
  stashAgo,
  type DraftStashItem,
  type DraftStashStorage,
} from "./draft-stash.ts";

const KEY = "agent:metre:s1";

function memoryStorage(initial: Record<string, string> = {}): DraftStashStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const item = (id: string, text = `t-${id}`, at = 1): DraftStashItem => ({ id, text, at });

describe("loadDraftStash / saveDraftStash", () => {
  it("uses the legacy injection key and round-trips", () => {
    expect(DRAFT_STASH_STORAGE_PREFIX).toBe("pinkie.metreStash.v1:");
    const storage = memoryStorage();
    expect(loadDraftStash(storage, KEY)).toEqual([]);
    expect(saveDraftStash(storage, KEY, [item("a")])).toBe(true);
    expect(storage.data.has(`pinkie.metreStash.v1:${KEY}`)).toBe(true);
    expect(loadDraftStash(storage, KEY)).toEqual([item("a")]);
  });

  it("removes the key when the list empties", () => {
    const storage = memoryStorage({ [`${DRAFT_STASH_STORAGE_PREFIX}${KEY}`]: JSON.stringify([item("a")]) });
    expect(saveDraftStash(storage, KEY, [])).toBe(true);
    expect(storage.data.size).toBe(0);
  });

  it("reads malformed data as unavailable (null), never as empty", () => {
    for (const raw of ["{oops", '{"id":"a"}', JSON.stringify([{ id: "a", text: "" }]), JSON.stringify([{ id: 1, text: "x" }])]) {
      expect(loadDraftStash(memoryStorage({ [`${DRAFT_STASH_STORAGE_PREFIX}${KEY}`]: raw }), KEY)).toBeNull();
    }
    expect(loadDraftStash(null, KEY)).toBeNull();
    expect(loadDraftStash(memoryStorage(), "")).toBeNull();
  });

  it("reports write failures instead of throwing", () => {
    const broken: DraftStashStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadDraftStash(broken, KEY)).toBeNull();
    expect(saveDraftStash(broken, KEY, [item("a")])).toBe(false);
  });
});

describe("pushDraftStash / removeDraftStash", () => {
  it("adds newest first and refuses past the cap", () => {
    expect(pushDraftStash([item("a")], item("b"))?.map((x) => x.id)).toEqual(["b", "a"]);
    const full = Array.from({ length: MAX_DRAFT_STASH }, (_, i) => item(`i${i}`));
    expect(MAX_DRAFT_STASH).toBe(20);
    expect(pushDraftStash(full, item("x"))).toBeNull();
  });

  it("removes by id", () => {
    expect(removeDraftStash([item("a"), item("b")], "a").map((x) => x.id)).toEqual(["b"]);
  });
});

describe("clipDraft / stashAgo", () => {
  it("collapses whitespace and clips by code point with an ellipsis", () => {
    expect(clipDraft("  a \n b ", 10)).toBe("a b");
    expect(clipDraft("一二三四五", 3)).toBe("一二三…");
    expect(clipDraft("😀😀😀", 2)).toBe("😀😀…");
  });

  it("labels relative times like the injection", () => {
    const now = 10_000_000;
    expect(stashAgo(now - 30_000, now)).toBe("刚才");
    expect(stashAgo(now - 5 * 60_000, now)).toBe("5 分钟前");
    expect(stashAgo(now - 2 * 3_600_000, now)).toBe("2 小时前");
    expect(stashAgo(now - 3 * 86_400_000, now)).toBe("3 天前");
    expect(stashAgo(now + 5000, now)).toBe("刚才");
  });
});

it("leaves ambiguous stored drafts untouched instead of removing both by ID", () => {
  const raw = JSON.stringify([item("same", "第一份"), item("same", "第二份")]);
  const key = DRAFT_STASH_STORAGE_PREFIX + KEY;
  const storage = memoryStorage({ [key]: raw });
  expect(loadDraftStash(storage, KEY)).toBeNull();
  expect(storage.data.get(key)).toBe(raw);
});

it("refuses a new ID collision so the composer keeps its draft", () => {
  expect(pushDraftStash([item("same")], item("same", "新的草稿"))).toBeNull();
});
