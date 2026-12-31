import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const android = "../../android/app/src/main";
const ios = "../../ios/Pinkie";

test("both system launch appearances use the same initial as the first app frame", () => {
  const paths = [...read(`${android}/res/drawable/pinkie_launch.xml`).matchAll(/android:pathData="([^"]+)"/g)].map(m => m[1]);
  assert.equal(paths.length, 2);
  assert.match(read(`${ios}/project.yml`), /UILaunchScreen: .*UIImageName: LaunchInitial/);
  const dir = `${ios}/Assets.xcassets/LaunchInitial.imageset`;
  const images = JSON.parse(read(`${dir}/Contents.json`)).images;
  assert.equal(images.length, 2);
  assert.equal(images[1].appearances[0].value, "dark");
  for (const image of images) {
    const svg = read(`${dir}/${image.filename}`);
    assert.deepEqual([...svg.matchAll(/ d="([^"]+)"/g)].map(m => m[1]), paths);
  }
});

test("arrival is a decorative overlay, not a wait before the app starts", () => {
  const src = `${android}/java/ai/openclaw/app`;
  const activity = read(`${src}/MainActivity.kt`);
  assert.match(activity, /InkArrival\(ready = currentViewModel != null, animate = savedInstanceState == null\)/);
  assert.doesNotMatch(activity, /destination\.await|delay\(/);
  const kotlin = read(`${src}/pinkie/ui/InkArrival.kt`);
  const swift = read(`${ios}/Sources/UI/InkArrival.swift`);
  for (const source of [kotlin, swift]) assert.match(source, /"Super Pinkie"/);
  assert.match(kotlin, /clearAndSetSemantics/);
  assert.doesNotMatch(kotlin, /pointerInput|clickable/);
  assert.match(swift, /allowsHitTesting\(false\)/);
  assert.match(swift, /accessibilityReduceMotion/);
  assert.match(read(`${ios}/Sources/PinkieApp.swift`), /overlay \{ InkArrival\(\) \}/);
});
