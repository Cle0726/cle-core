// Photon runtime tests cover BMP->PNG byte conversion and guaranteed image release.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  free: vi.fn(),
  getBytes: vi.fn(),
  newFromByteslice: vi.fn(),
}));

vi.mock("@silvia-odwyer/photon-node", () => ({
  default: {
    PhotonImage: {
      new_from_byteslice: state.newFromByteslice,
    },
  },
}));

import { convertBmpToPngWithPhoton } from "./photon.runtime.js";

describe("convertBmpToPngWithPhoton", () => {
  beforeEach(() => {
    state.free.mockReset();
    state.getBytes.mockReset();
    state.newFromByteslice.mockReset();
    state.newFromByteslice.mockImplementation(() => ({
      get_bytes: state.getBytes,
      free: state.free,
    }));
  });

  it("returns the encoded bytes as a Buffer and frees the image", () => {
    state.getBytes.mockReturnValue(new Uint8Array([1, 2, 3]));
    const input = Buffer.from([9, 9]);

    const out = convertBmpToPngWithPhoton(input);

    expect(Buffer.isBuffer(out)).toBe(true);
    expect([...out]).toEqual([1, 2, 3]);
    expect(state.newFromByteslice).toHaveBeenCalledWith(input);
    expect(state.free).toHaveBeenCalledTimes(1);
  });

  it("frees the image when reading bytes throws", () => {
    state.getBytes.mockImplementation(() => {
      throw new Error("encode failed");
    });

    expect(() => convertBmpToPngWithPhoton(Buffer.from([0]))).toThrow("encode failed");
    expect(state.free).toHaveBeenCalledTimes(1);
  });

  it("propagates decode errors without calling free", () => {
    state.newFromByteslice.mockImplementation(() => {
      throw new Error("decode failed");
    });

    expect(() => convertBmpToPngWithPhoton(Buffer.from([0]))).toThrow("decode failed");
    expect(state.free).not.toHaveBeenCalled();
  });
});
