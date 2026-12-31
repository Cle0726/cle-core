import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const scenes = JSON.parse(read("./engraving/flourishes.json"));
const { strokes } = JSON.parse(read("./engraving/letter.json"));

test("every active state on both clients has a drawing, separate from the idle signature", () => {
  const kotlin = read("../../android/app/src/main/java/ai/openclaw/app/pinkie/ui/Signature.kt");
  const swift = read("../../ios/Pinkie/Sources/UI/InkState.swift");
  const states = ["name", ...Object.keys(scenes)].sort();
  const android = [...kotlin.matchAll(/^  (\w+)\("/gm)].map(m => m[1].toLowerCase());
  const ios = swift.match(/^    case name,.*$/m)[0].trim().slice(5).split(", ");
  assert.deepEqual(android.sort(), states);
  assert.deepEqual(ios.sort(), states);
  assert.notDeepEqual(scenes.memory, scenes.search);
});

test("cold launch uses a single system mark, never a second portrait in the activity", () => {
  const main = "../../android/app/src/main";
  for (const folder of ["values", "values-night"]) {
    const theme = read(`${main}/res/${folder}/themes.xml`);
    assert.match(theme, /windowSplashScreenAnimatedIcon">@drawable\/pinkie_launch</);
    assert.match(theme, /windowSplashScreenBackground">@color\/pinkie_window</);
  }
  const mark = read(`${main}/res/drawable/pinkie_launch.xml`);
  assert.match(mark, /<vector /);
  assert.doesNotMatch(mark, /avatar|ic_launcher/);
  const activity = read(`${main}/java/ai/openclaw/app/MainActivity.kt`);
  assert.doesNotMatch(activity, /pinkie_avatar|StartupSurface\(/);
});

test("native path parsers always receive complete, finite pen commands", () => {
  for (const scene of Object.values(scenes)) {
    assert.ok(scene.period > 0 && scene.groups.length);
    for (const group of scene.groups) {
      assert.ok(group.lines.length > 0);
      for (const { path, d, t } of group.lines) {
        assert.ok(d > 0 && t >= 0 && t + d < scene.period);
        assert.ok(path.every(Number.isFinite));
        assert.equal(path[0], 0);
        let i = 0;
        while (i < path.length) {
          const count = [2, 2, 4, 6, 0][path[i]];
          assert.ok(count !== undefined);
          i += count + 1;
        }
        assert.equal(i, path.length);
      }
    }
  }
});

test("six separately timed letters, each i dotted in place, then the gold ribbon", () => {
  for (const next of [2, 4, 6, 9, 11, 12]) {
    const previous = strokes[next - 1];
    assert.ok(strokes[next].t > previous.t + previous.d);
  }
  assert.equal(strokes[12].t + strokes[12].d, 1350);
});

test("Android and iOS agree on every action, mark, motion and tool alias", () => {
  const android = "../../android/app/src/main/java/ai/openclaw/app/pinkie";
  const apple = "../../ios/Pinkie";
  function collect(text, pattern) {
    return Object.fromEntries([...text.matchAll(pattern)].map(([, key, ...fields]) =>
      [key.toLowerCase(), fields.map((field) => field.toLowerCase())]));
  }
  const kotlin = collect(read(android + "/ui/InkCue.kt"), /  (\w+)\(InkWave\.(\w+), (\d+), "([\d ]+)"\)/g);
  const swift = collect(read(apple + "/Sources/UI/InkCue.swift"), /case \.(\w+): \(\.(\w+), (\d+), "([\d ]+)"\)/g);
  assert.equal(Object.keys(kotlin).length, 31);
  assert.deepEqual(swift, kotlin);
  const aliases = collect(read(android.replace("/main/", "/test/") + "/ui/InkCueTest.kt"), /"(\w+)" to InkCue\.(\w+)/g);
  const appleAliases = collect(read(apple + "/Tests/InkCueTests.swift"), /"(\w+)": \.(\w+)/g);
  assert.equal(Object.keys(aliases).length, 34);
  assert.deepEqual(aliases, appleAliases);
});
