// Cross-client design tokens and wiring. Does not replace a device screenshot test.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function luminance(hex) {
  const [r, g, b] = hex.match(/../g).map(pair => parseInt(pair, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const android = "android/app/src/main/java/ai/openclaw/app/pinkie/ui/";
const ios = "ios/Pinkie/Sources/UI/";
const source = name => readFile(new URL("../../apps/" + name, import.meta.url), "utf8");

test("mobile plans share stationery colors with legible active text on both paper tones", async () => {
  const kotlin = await source(android + "PinkieStationery.kt");
  const swift = await source(ios + "Glass.swift");
  const tokens = {};
  for (const [kt, iosName] of [["stationeryRose", "rose"], ["stationeryGold", "gold"], ["sheetPaper", "paper"]]) {
    const androidLine = kotlin.split("\n").find(line => line.includes("fun " + kt + "()"));
    const swiftLine = swift.split("\n").find(line => line.includes("static let " + iosName + " = both("));
    const androidPair = [...androidLine.matchAll(/0xFF([A-F0-9]{6})/gi)].map(m => m[1]).reverse();
    const iosPair = [...swiftLine.matchAll(/0x([A-F0-9]{6})/gi)].map(m => m[1]);
    assert.equal(iosPair.length, 2);
    assert.deepEqual(androidPair, iosPair, iosName);
    tokens[iosName] = iosPair;
  }
  for (const [index, ink] of tokens.rose.entries()) {
    const a = luminance(ink), b = luminance(tokens.paper[index]);
    assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5);
    assert.ok(parseInt(ink.slice(0, 2), 16) > parseInt(ink.slice(4), 16), "rose, not blue");
  }
});

test("both chat surfaces use the same native plan sheet, independent of the chat accent", async () => {
  for (const [root, card, direct, computer, rose] of [
    [android, "PlanCard.kt", "DirectChatPane.kt", "PinkieChat.kt", "stationeryRose()"],
    [ios, "PlanCardView.swift", "DirectChatPane.swift", "ChatPane.swift", "Glass.rose"],
  ]) {
    const view = await source(root + card);
    for (const part of ["letterPaper()", rose, "plan.progressFraction", "plan.isFinished", "plan.runId"]) {
      assert.ok(view.includes(part), card + ": " + part);
    }
    assert.doesNotMatch(view, /Glass\.accent|colorScheme\.primary|airmailBlue|Color\.blue/);
    for (const name of [direct, computer]) {
      assert.match(await source(root + name), /MobilePlanCard\(/);
    }
  }
});
