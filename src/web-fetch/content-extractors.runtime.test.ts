/** Tests the web fetch readable-content extractor bridge: ordering, fallthrough, and error isolation. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { resolvePluginWebContentExtractorsMock } = vi.hoisted(() => ({
  resolvePluginWebContentExtractorsMock: vi.fn(),
}));

vi.mock("../plugins/web-content-extractors.runtime.js", () => ({
  resolvePluginWebContentExtractors: resolvePluginWebContentExtractorsMock,
}));

type Extractor = {
  id: string;
  extract: ReturnType<typeof vi.fn>;
};

function makeExtractor(id: string, impl: (...args: unknown[]) => unknown): Extractor {
  return { id, extract: vi.fn(impl) };
}

async function loadSubject() {
  vi.resetModules();
  return await import("./content-extractors.runtime.js");
}

const baseParams = {
  html: "<html><body>hi</body></html>",
  url: "https://example.com/a",
  extractMode: "markdown" as const,
};

describe("extractReadableContent", () => {
  beforeEach(() => {
    resolvePluginWebContentExtractorsMock.mockReset();
  });

  it("returns null when no extractors are registered", async () => {
    resolvePluginWebContentExtractorsMock.mockReturnValue([]);
    const { extractReadableContent } = await loadSubject();
    await expect(extractReadableContent(baseParams)).resolves.toBeNull();
  });

  it("returns the first extractor result with its id attached", async () => {
    const first = makeExtractor("first", () => ({ text: "hello", title: "T" }));
    const second = makeExtractor("second", () => ({ text: "other" }));
    resolvePluginWebContentExtractorsMock.mockReturnValue([first, second]);
    const { extractReadableContent } = await loadSubject();

    await expect(extractReadableContent(baseParams)).resolves.toEqual({
      text: "hello",
      title: "T",
      extractor: "first",
    });
    expect(second.extract).not.toHaveBeenCalled();
    expect(first.extract).toHaveBeenCalledWith({
      html: baseParams.html,
      url: baseParams.url,
      extractMode: "markdown",
    });
  });

  it("skips extractors that return null, undefined, or empty text", async () => {
    const extractors = [
      makeExtractor("nullish", () => null),
      makeExtractor("undef", () => undefined),
      makeExtractor("empty", () => ({ text: "" })),
      makeExtractor("good", () => ({ text: "ok" })),
    ];
    resolvePluginWebContentExtractorsMock.mockReturnValue(extractors);
    const { extractReadableContent } = await loadSubject();

    const result = await extractReadableContent(baseParams);
    expect(result?.extractor).toBe("good");
    expect(extractors[2].extract).toHaveBeenCalledTimes(1);
  });

  it("continues past extractors that throw or reject", async () => {
    const throwing = makeExtractor("throws", () => {
      throw new Error("boom");
    });
    const rejecting = makeExtractor("rejects", () => Promise.reject(new Error("nope")));
    const good = makeExtractor("good", async () => ({ text: "fine" }));
    resolvePluginWebContentExtractorsMock.mockReturnValue([throwing, rejecting, good]);
    const { extractReadableContent } = await loadSubject();

    const result = await extractReadableContent({ ...baseParams, extractMode: "text" });
    expect(result).toEqual({ text: "fine", extractor: "good" });
    expect(good.extract).toHaveBeenCalledWith(expect.objectContaining({ extractMode: "text" }));
  });

  it("returns null when every extractor fails or yields nothing", async () => {
    resolvePluginWebContentExtractorsMock.mockReturnValue([
      makeExtractor("a", () => {
        throw new Error("x");
      }),
      makeExtractor("b", () => ({ text: "" })),
    ]);
    const { extractReadableContent } = await loadSubject();
    await expect(extractReadableContent(baseParams)).resolves.toBeNull();
  });

  it("returns null when the extractor loader itself fails", async () => {
    resolvePluginWebContentExtractorsMock.mockRejectedValue(new Error("registry down"));
    const { extractReadableContent } = await loadSubject();
    await expect(extractReadableContent(baseParams)).resolves.toBeNull();
  });

  it("passes config to the resolver only when provided, and caches per config", async () => {
    resolvePluginWebContentExtractorsMock.mockReturnValue([
      makeExtractor("a", () => ({ text: "x" })),
    ]);
    const { extractReadableContent } = await loadSubject();
    const config = {} as never;

    await extractReadableContent(baseParams);
    await extractReadableContent(baseParams);
    expect(resolvePluginWebContentExtractorsMock).toHaveBeenCalledTimes(1);
    expect(resolvePluginWebContentExtractorsMock).toHaveBeenLastCalledWith(undefined);

    await extractReadableContent({ ...baseParams, config });
    await extractReadableContent({ ...baseParams, config });
    expect(resolvePluginWebContentExtractorsMock).toHaveBeenCalledTimes(2);
    expect(resolvePluginWebContentExtractorsMock).toHaveBeenLastCalledWith({ config });
  });
});
