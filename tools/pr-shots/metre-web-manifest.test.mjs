import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startShotManifest } from "./metre-web/lib.mjs";

// Two small, non-square PNGs. No browser, build, or image library required.
const portrait = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAFUlEQVR4AWP8DwQMQMDEAAVMDFAAAGIKBAIK9AupAAAAAElFTkSuQmCC",
  "base64",
);
const landscape = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAEUlEQVR4AWNUAQIGKGBiQAIADYYAlJLQcWwAAAAASUVORK5CYII=",
  "base64",
);

function output(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "metre-web-shots-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "shots.jsonl");
  return { dir, file, read: () => readFileSync(file, "utf8") };
}

test("records actual PNG dimensions, byte count and digest in capture order", (t) => {
  const { dir, read } = output(t);
  const shots = startShotManifest(dir);
  shots.record("mw-offline-recover-day-wide.png", portrait);
  shots.record("gallery-night.png", landscape);
  shots.finish();

  const [first, second, ...rest] = read().split("\n");
  assert.deepEqual(rest, [""]);
  assert.deepEqual(JSON.parse(first), {
    name: "mw-offline-recover-day-wide",
    file: "mw-offline-recover-day-wide.png",
    os: process.platform,
    browser: "chromium",
    width: 2,
    height: 3,
    bytes: 78,
    sha256: "845111d8da2928eaab7ee5ee6fc634da91bcd46d8623dc4e4e876002c3b4f83f",
  });
  assert.equal(JSON.parse(second).name, "gallery-night");
});

test("a repeated output name records only the final PNG on disk", (t) => {
  const { dir, read } = output(t);
  const shots = startShotManifest(dir);
  shots.record("gallery-day.png", portrait);
  shots.record("gallery-day.png", landscape);
  shots.finish();

  const row = JSON.parse(read());
  assert.equal(row.width, 3);
  assert.equal(row.height, 2);
  assert.equal(row.bytes, 74);
  assert.equal(row.sha256, "ef62893b33cc057b1879cd1c637467d19c2e51750ff35417dcd4540addece168");
});

test("an interrupted run cannot advertise stale or partially captured evidence", (t) => {
  const { dir, file, read } = output(t);
  writeFileSync(file, '{"file":"stale.png"}\n');
  const shots = startShotManifest(dir);
  shots.record("first.png", portrait);
  assert.throws(() => shots.record("broken.png", portrait.subarray(0, 20)), /broken\.png/);
  assert.equal(read(), "");
});

test("does not record non-PNG data or empty image dimensions", (t) => {
  const { dir, read } = output(t);
  const shots = startShotManifest(dir);
  const badHeader = Buffer.from(portrait);
  badHeader[12] = 0;
  assert.throws(() => shots.record("wrong.png", badHeader), /wrong\.png/);
  for (const offset of [16, 20]) {
    const empty = Buffer.from(portrait);
    empty.writeUInt32BE(0, offset);
    assert.throws(() => shots.record("empty.png", empty), /empty\.png/);
  }
  shots.finish();
  assert.equal(read(), "");
});
