import assert from "node:assert/strict";
import { test } from "vitest";
import * as S from "./metre-backdrop-scene.ts";
test("Pixel ripples and stand displacement", () => {
  const cols = 360,
    rows = 120,
    band = 66;
  const sc = S.buildScene({ cols, rows, band, dark: true, home: true, lamps: ["run", "done"] });
  const { floorY } = sc.anchors;
  // 静的一层分两份：拿掉东西的 base 和完整的 buf；东西各成一组
  assert.ok(sc.groups.length > 4, "谱台、椅子、指挥台各记成一组");
  let diff = 0;
  for (let i = 0; i < sc.buf.length; i++)
    if (sc.buf[i] !== sc.base[i]) {
      diff++;
      assert.ok(sc.obj[i], "buf 和 base 只在东西上不同");
    }
  assert.ok(diff > 0);
  const still = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [], 0, still);
  // 点在地板中段：落点起一圈水波，地板的像素被顶起来
  const rp = S.makeRipples(sc, 150, floorY + 30, 0);
  assert.equal(rp.length, 1);
  const mid = new Uint32Array(cols * rows);
  const top = S.compose(sc, 0, false, rp, rp[0].t0 + 120, mid);
  let changed = 0,
    far = 0;
  for (let i = 0; i < mid.length; i++)
    if (mid[i] !== still[i]) {
      changed++;
      if (Math.floor(i / cols) < floorY - 40) far++;
    }
  assert.ok(changed > 200, "地面在动");
  assert.equal(far, 0, "刚起波时只有落点附近在动");
  assert.ok(top !== null && top >= 0 && top < rows);
  // 结束之后和没点过一模一样（不留残影）
  const after = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, rp, rp[0].t0 + S.RIPPLE_MS + 1, after);
  assert.deepEqual(Array.from(after), Array.from(still));
  // 点在上面的空处：波就在点的地方（不是只有下面的地板有反应），还有音符
  const air = S.makeRipples(sc, 150, 12, 0)[0];
  assert.ok(air.air, "地板以上的点击是地板以上的水波");
  const up = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [air], air.t0 + 300, up);
  let near = 0;
  for (let y = 0; y < 40; y++)
    for (let x = 110; x <= 190; x++) if (up[y * cols + x] !== still[y * cols + x]) near++;
  assert.ok(near > 100, "点的地方荡开一圈");
  assert.ok(S.SPRITES.noteEighth && S.SPRITES.noteHead, "音符和符头是像素精灵");
  // 点在谱台上：波从它脚下起
  const stand = sc.groups.find((g) => g && g.kind === "stand" && g.foot < rows);
  assert.ok(stand);
  const hit = S.makeRipples(sc, stand.cx, stand.y0 + 3, 0)[0];
  assert.equal(hit.group, stand.id);
});
test("The paper dent stops at the floor", () => {
  const cols = 360,
    rows = 160,
    band = 66;
  const sc = S.buildScene({ cols, rows, band, dark: true, home: true, lamps: ["run"] });
  const still = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [], 0, still);
  const air = S.makeRipples(sc, 150, 30, 0)[0];
  // 压下去的那一刻：谱纸显出来，坑在点的地方，地平线以下不动
  const dent = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [air], air.t0 + 100, dent);
  let near = 0,
    below = 0;
  for (let i = 0; i < dent.length; i++)
    if (dent[i] !== still[i]) {
      const y = Math.floor(i / cols),
        x = i % cols;
      if (y >= sc.anchors.floorY) below++;
      else if (Math.hypot(x - 150, y - 30) < 60) near++;
    }
  assert.ok(near > 300, "谱纸和坑就在点的地方");
  assert.equal(below, 0, "竖直面在墙和地板的交线截断");
  // 同一个时刻画两遍完全一样；结束后不留残影
  const again = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [air], air.t0 + 100, again);
  assert.deepEqual(Array.from(again), Array.from(dent));
  const after = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [air], air.t0 + S.RIPPLE_MS + 1, after);
  assert.deepEqual(Array.from(after), Array.from(still));
});
test("Floor echoes decay without ghosts", () => {
  const cols = 580,
    rows = 239,
    band = 126;
  const sc = S.buildScene({ cols, rows, band, dark: true, home: true, lamps: ["run", "done"] });
  const { floorY } = sc.anchors;
  const still = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [], 0, still);
  const rs = S.makeRipples(sc, 250, 90, 0);
  assert.equal(rs.length, 2, "竖直面一个 + 落到地板上的回声一个");
  const [air, echo] = rs;
  assert.ok(air.air && echo.echo && !echo.air, "回声是地板上的波");
  assert.ok(echo.t0 > air.t0 && echo.t0 - air.t0 <= 360, "涟漪走到墙脚（最晚 360ms）才落到地板上");
  const rowsChanged = (buf: Uint32Array, y0: number, y1: number) => {
    let n = 0;
    for (let y = y0; y < y1; y++)
      for (let x = 0; x < cols; x++) if (buf[y * cols + x] !== still[y * cols + x]) n++;
    return n;
  };
  const early = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, rs, air.t0 + 100, early);
  assert.equal(rowsChanged(early, floorY, rows), 0, "还没落地时地板不动");
  const late = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, rs, echo.t0 + 600, late);
  assert.ok(rowsChanged(late, floorY, rows) > 300, "落地后地板荡开");
  // 回声没有自己的符头和音符：只看地板以上，单独画回声和什么都不点一样
  const only = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [echo], echo.t0 + 200, only);
  const objTop = Math.min(...sc.groups.filter((g) => g !== null).map((g) => g.y0));
  assert.equal(
    rowsChanged(only, 0, objTop - 6),
    0,
    "回声不在空中画东西（谱台跟着地板起伏，它们以上不动）",
  );
  // 谱纸跟着波走：涟漪走完以后不留一块不动的谱纸
  const tail = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [air], air.t0 + 1150, tail);
  // （音符还在往上飘，只看落点下面那半圈）
  assert.ok(rowsChanged(tail, 110, floorY) < 40, "涟漪走完，谱纸也隐回去");
  const mid = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, [air], air.t0 + 500, mid);
  assert.ok(rowsChanged(mid, 110, floorY) > 200, "涟漪走的时候，谱纸跟着亮");
  const after = new Uint32Array(cols * rows);
  S.compose(sc, 0, false, rs, echo.t0 + S.RIPPLE_MS + 1, after);
  assert.deepEqual(Array.from(after), Array.from(still), "都走完了不留残影");
});
test("Only the nearest stand lights up", () => {
  const opts: S.BuildSceneOptions = {
    cols: 580,
    rows: 239,
    band: 126,
    dark: true,
    home: true,
    lamps: ["run", "done"],
  };
  const sc = S.buildScene(opts);
  const off = sc.anchors.slots.findIndex((sl) => sl.state === "off" && sl.depth === 1);
  const sl = sc.anchors.slots[off];
  assert.equal(S.nearestSlot(sc, sl.cx + 2, sl.base - 20), off, "点在谱台上 / 旁边：找到它");
  assert.equal(S.nearestSlot(sc, sl.cx, 5), -1, "上面空处离谱台远：不亮");
  const lit = S.buildScene({ ...opts, flash: off });
  assert.equal(lit.anchors.slots[off].state, "tap", "不亮的灯亮成 tap 色");
  let near = 0,
    far = 0;
  for (let i = 0; i < sc.buf.length; i++)
    if (sc.buf[i] !== lit.buf[i]) {
      const x = i % opts.cols;
      if (Math.abs(x - sl.cx) < 40) near++;
      else far++;
    }
  assert.ok(near > 40, "灯和光晕亮起来");
  assert.equal(far, 0, "只有那一个谱台");
});
test("Home dims the sky only", () => {
  for (const dark of [true, false]) {
    const home = S.buildScene({ cols: 360, rows: 160, band: 66, dark, home: true, lamps: ["run"] });
    const chat = S.buildScene({
      cols: 360,
      rows: 160,
      band: 66,
      dark,
      home: false,
      lamps: ["run"],
    });
    assert.ok(home.upDim > 0 && !chat.upDim, "只有首页退");
    for (let i = 0; i < home.buf.length; i++)
      if (home.buf[i] !== home.base[i]) assert.ok(home.obj[i], "buf 和 base 只在东西上不同");
  }
});
test("Lamp transitions and sky breathing", () => {
  for (const dark of [true, false]) {
    const opts = { cols: 580, rows: 239, band: 126, dark, home: true };
    const at = (lamp: S.LampState) => S.buildScene({ ...opts, lamps: [lamp] });
    const [run, dim1, dim2, done] = (["run", "dim1", "dim2", "done"] as const).map(at);
    const diff = (a: S.Scene, b: S.Scene) =>
      a.buf.reduce((n, v, i) => n + Number(v !== b.buf[i]), 0);
    assert.ok(
      diff(run, dim1) > 0 && diff(dim1, dim2) > 0 && diff(dim2, done) > 0,
      "在奏 → 做完中间有两档",
    );
    // 呼吸：只动舞台口的天幕，不动谱台、指挥台；不呼吸时和原来一模一样
    const still = new Uint32Array(opts.cols * opts.rows);
    S.compose(run, 0, false, [], 0, still);
    run.breath = 3;
    const deep = new Uint32Array(opts.cols * opts.rows);
    S.compose(run, 0, false, [], 0, deep);
    const { sky } = run.anchors;
    let inside = 0;
    for (let i = 0; i < deep.length; i++)
      if (deep[i] !== still[i]) {
        const x = i % opts.cols,
          y = Math.floor(i / opts.cols);
        assert.ok(
          x >= sky.x0 && x <= sky.x1 && y >= sky.y0 && y < sky.y1 && !run.obj[i],
          "只在天幕里",
        );
        inside++;
      }
    assert.ok(inside > 200, "天幕在呼吸");
    run.breath = 0;
    const back = new Uint32Array(opts.cols * opts.rows);
    S.compose(run, 0, false, [], 0, back);
    assert.deepEqual(Array.from(back), Array.from(still));
  }
});
