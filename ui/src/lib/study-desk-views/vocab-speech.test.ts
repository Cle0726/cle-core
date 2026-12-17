import { afterEach, expect, it, vi } from "vitest";
import { mountVocabView } from "./vocab.ts";

class TestUtterance extends EventTarget {
  constructor(readonly text: string) {
    super();
  }
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("only cancels the latest pronunciation if the current list removes its word", async () => {
  vi.stubGlobal("SpeechSynthesisUtterance", TestUtterance);
  const root = document.createElement("div");
  document.body.append(root);
  const spoken: TestUtterance[] = [];
  const cancel = vi.fn();
  const engine = {
    getVoices: () => [],
    speak: (utterance: TestUtterance) => spoken.push(utterance),
    cancel,
  } as unknown as SpeechSynthesis;
  const words = [
    { id: "amb", word: "ambulance", status: "ready" },
    { id: "rel", word: "reliable", status: "ready" },
  ];
  const exams = [
    { id: "pretco-b", name: "英语 B 级", short: "B 级" },
    { id: "cet4", name: "英语四级", short: "四级" },
  ];
  const stale = Promise.withResolvers<readonly (typeof words)[number][]>();
  const runtime = mountVocabView(root, {
    desk: { icon: () => document.createElement("i"), local: () => ({}) },
    request: async <T>(_method: string, params?: Record<string, unknown>) => {
      const selected =
        params?.exam === "pretco-b"
          ? await stale.promise
          : params?.exam === "cet4"
            ? [words[1]]
            : words;
      return { words: selected, exams } as T;
    },
    go: vi.fn(),
    speechSynthesis: engine,
  });
  const button = (word: string) =>
    root.querySelector<HTMLButtonElement>(`[aria-label="朗读 ${word}"]`);
  const filter = (exam: string) => {
    const select = root.querySelector<HTMLSelectElement>(".v-exam-filter");
    expect(select).not.toBeNull();
    select!.value = exam;
    select!.dispatchEvent(new Event("change", { bubbles: true }));
  };
  try {
    await vi.waitFor(() => expect(button("ambulance")).not.toBeNull());
    button("ambulance")?.click();
    button("reliable")?.click();
    expect(spoken.map((item) => item.text)).toEqual(["ambulance", "reliable"]);
    expect(cancel).toHaveBeenCalledTimes(2);
    spoken[0].dispatchEvent(new Event("error")); // A stale cancel must not clear the new word.

    filter("pretco-b"); // Slow response would remove reliable.
    filter("cet4"); // Fast response keeps reliable.
    await vi.waitFor(() => expect(button("ambulance")).toBeNull());
    stale.resolve([words[0]]);
    await stale.promise;
    expect(button("reliable")).not.toBeNull();
    expect(cancel).toHaveBeenCalledTimes(2);

    filter("pretco-b");
    await vi.waitFor(() => expect(button("reliable")).toBeNull());
    expect(cancel).toHaveBeenCalledTimes(3);

    button("ambulance")?.click();
    spoken.at(-1)?.dispatchEvent(new Event("end"));
    filter("cet4");
    await vi.waitFor(() => expect(button("ambulance")).toBeNull());
    expect(cancel).toHaveBeenCalledTimes(4);
  } finally {
    runtime.unmount();
  }
});
