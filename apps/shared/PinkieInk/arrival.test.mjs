import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const android = "../../android/app/src/main";
const ios = "../../ios/Pinkie";

test("both system launch appearances keep the winged letter, full wordmark and loop in register", () => {
  const paths = [...read(`${android}/res/drawable/pinkie_launch.xml`).matchAll(/android:pathData="([^"]+)"/g)].map(m => m[1]);
  const lettering = paths.find(path => path.length > 5000);
  assert.ok(lettering && lettering.split("M").length > 11, "use the whole Cormorant signature, not a monogram");
  assert.ok(paths.includes("M130,101L158,101L158,120L130,120Z"), "envelope");
  assert.ok(paths.some(path => path.startsWith("M71,173 C93,167") && path.endsWith("217,171")), "infinity ribbon");
  for (const path of paths) {
    for (const [, x, y] of path.matchAll(/([\d.]+),([\d.]+)/g)) {
      assert.ok(Math.hypot(Number(x) - 144, Number(y) - 144) <= 96, "outside the Android icon mask");
    }
  }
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
  for (const source of [kotlin, swift]) {
    assert.match(source, /AirMail\(/);
    assert.doesNotMatch(source, /Text\(.*"Super Pinkie"/, "do not substitute a second headline");
  }
  assert.match(kotlin, /R\.drawable\.pinkie_launch/);
  assert.match(kotlin, /ValueAnimator\.areAnimatorsEnabled/);
  assert.match(swift, /Image\("LaunchInitial"\)/);
  const vector = read(`${android}/res/drawable/pinkie_launch.xml`).match(/M71,173 [^"]+/)[0];
  const knots = vector.match(/\d+/g).map(Number);
  const guide = kotlin.match(/moveTo\(71f,[\s\S]+?217f, 171f\)/)[0];
  assert.deepEqual(guide.match(/\d+/g).map(Number), knots);
  const curves = [...swift.matchAll(/path\.addCurve\(to: (.*)/g)];
  assert.match(swift, /path\.move\(to: CGPoint\(x: 71, y: 173\)/);
  assert.deepEqual(curves.flatMap(([, line]) => {
    const [x, y, ...controls] = [...line.matchAll(/[xy]: (\d+)/g)].map(m => Number(m[1]));
    return [...controls, x, y];
  }), knots.slice(2));
  assert.match(kotlin, /clearAndSetSemantics/);
  assert.doesNotMatch(kotlin, /pointerInput|clickable/);
  assert.match(swift, /allowsHitTesting\(false\)/);
  assert.match(swift, /accessibilityReduceMotion/);
  assert.match(read(`${ios}/Sources/PinkieApp.swift`), /overlay \{ InkArrival\(\) \}/);
});
