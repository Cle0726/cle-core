// Audio codec tests cover PCM resampling and G.711 mu-law conversion.
import { describe, expect, it } from "vitest";
import {
  convertPcmToMulaw8k,
  mulawToPcm,
  pcmToMulaw,
  resamplePcm,
  resamplePcmTo8k,
} from "./audio-codec.js";

function pcmFrom(samples: number[]): Buffer {
  const buf = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => buf.writeInt16LE(s, i * 2));
  return buf;
}

function samplesOf(buf: Buffer): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    out.push(buf.readInt16LE(i));
  }
  return out;
}

describe("resamplePcm", () => {
  it("returns the same buffer when rates match", () => {
    const input = pcmFrom([1, 2, 3]);
    expect(resamplePcm(input, 8000, 8000)).toBe(input);
  });

  it("returns an empty buffer for empty or sub-sample input", () => {
    expect(resamplePcm(Buffer.alloc(0), 16000, 8000).length).toBe(0);
    expect(resamplePcm(Buffer.alloc(1), 16000, 8000).length).toBe(0);
  });

  it("produces the expected sample count when downsampling and upsampling", () => {
    const input = pcmFrom(Array.from({ length: 160 }, () => 1000));
    expect(resamplePcm(input, 16000, 8000).length / 2).toBe(80);
    expect(resamplePcm(input, 8000, 16000).length / 2).toBe(320);
  });

  it("preserves a constant DC level away from the edges", () => {
    const input = pcmFrom(Array.from({ length: 480 }, () => 2000));
    const out = samplesOf(resamplePcm(input, 24000, 8000));
    const mid = out[Math.floor(out.length / 2)] ?? 0;
    expect(Math.abs(mid - 2000)).toBeLessThan(50);
  });

  it("resamplePcmTo8k targets the 8 kHz telephony rate", () => {
    const input = pcmFrom(Array.from({ length: 240 }, () => 0));
    expect(resamplePcmTo8k(input, 24000).length / 2).toBe(80);
  });
});

describe("mu-law conversion", () => {
  it("maps silence to 0xff and back to zero", () => {
    expect([...pcmToMulaw(pcmFrom([0]))]).toEqual([0xff]);
    expect(samplesOf(mulawToPcm(Buffer.from([0xff])))).toEqual([0]);
  });

  it("encodes one byte per sample and decodes two bytes per byte", () => {
    expect(pcmToMulaw(pcmFrom([1, 2, 3, 4])).length).toBe(4);
    expect(mulawToPcm(Buffer.from([0x00, 0x7f, 0xff])).length).toBe(6);
  });

  it("round-trips within companding error and keeps sign", () => {
    const inputs = [100, -100, 1000, -1000, 8000, -8000, 20000, -20000];
    const decoded = samplesOf(mulawToPcm(pcmToMulaw(pcmFrom(inputs))));
    decoded.forEach((value, i) => {
      const original = inputs[i] ?? 0;
      expect(Math.sign(value)).toBe(Math.sign(original));
      expect(Math.abs(value - original)).toBeLessThanOrEqual(Math.abs(original) * 0.07 + 8);
    });
  });

  it("clips extreme samples to the same code as the clip level", () => {
    expect(pcmToMulaw(pcmFrom([32767]))[0]).toBe(pcmToMulaw(pcmFrom([32635]))[0]);
    expect(pcmToMulaw(pcmFrom([-32768]))[0]).toBe(pcmToMulaw(pcmFrom([-32635]))[0]);
  });

  it("convertPcmToMulaw8k resamples then encodes", () => {
    const input = pcmFrom(Array.from({ length: 160 }, () => 0));
    const out = convertPcmToMulaw8k(input, 16000);
    expect(out.length).toBe(80);
    expect(out.every((b) => b === 0xff)).toBe(true);
  });
});
