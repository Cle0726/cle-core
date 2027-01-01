// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createCleSpaceFactory, type ThreeNamespace } from "./space.ts";

// Local Three fixture for independent stage/engine renderer ownership. The
// broader signature geometry suite keeps its own fixture and ownership.
function createMockThree(options: { throwOnRenderer?: boolean } = {}) {
  const disposeSpy = vi.fn<() => void>();
  const forceContextLossSpy = vi.fn<() => void>();
  const renderSpy = vi.fn<() => void>();
  const setPixelRatioSpy = vi.fn<(ratio: number) => void>();
  const setSizeSpy = vi.fn<(w: number, h: number, updateStyle?: boolean) => void>();
  const geometryDisposeSpy = vi.fn<() => void>();
  const materialDisposeSpy = vi.fn<() => void>();

  class MockVector2 {
    x: number;
    y: number;
    constructor(x = 0, y = 0) {
      this.x = x;
      this.y = y;
    }
    set(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
  }

  class MockVector3 {
    x: number;
    y: number;
    z: number;
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    project(): this {
      this.x = this.x / 10;
      this.y = this.y / 10;
      return this;
    }
  }

  class MockColor {
    value: string | number;
    constructor(value: string | number = "#000000") {
      this.value = value;
    }
    set(value: string | number): this {
      this.value = value;
      return this;
    }
  }

  class MockSphere {
    center: MockVector3;
    radius: number;
    constructor(center = new MockVector3(), radius = 0) {
      this.center = center;
      this.radius = radius;
    }
  }

  class MockBufferAttribute {
    needsUpdate = false;
    usage = 0;
    readonly array: Float32Array;
    readonly itemSize: number;
    constructor(array: Float32Array, itemSize: number) {
      this.array = array;
      this.itemSize = itemSize;
    }
    setUsage(usage: number): this {
      this.usage = usage;
      return this;
    }
  }

  class MockBufferGeometry {
    boundingSphere: MockSphere | null = null;
    readonly attributes = new Map<string, MockBufferAttribute>();
    setAttribute(name: string, attr: MockBufferAttribute): void {
      this.attributes.set(name, attr);
    }
    dispose(): void {
      geometryDisposeSpy();
    }
  }

  class MockPlaneGeometry {
    dispose(): void {
      geometryDisposeSpy();
    }
  }

  class MockShaderMaterial {
    blending = 1;
    needsUpdate = false;
    readonly uniforms: Record<string, { value: unknown }>;
    constructor(params: { uniforms: Record<string, { value: unknown }> }) {
      this.uniforms = params.uniforms;
    }
    dispose(): void {
      materialDisposeSpy();
    }
  }

  class MockPoints {
    readonly geometry: MockBufferGeometry;
    readonly material: MockShaderMaterial;
    frustumCulled = true;
    constructor(geometry: MockBufferGeometry, material: MockShaderMaterial) {
      this.geometry = geometry;
      this.material = material;
    }
  }

  class MockMesh {
    readonly geometry: MockPlaneGeometry;
    readonly material: MockShaderMaterial;
    position = {
      x: 0,
      y: 0,
      z: 0,
      set(x: number, y: number, z: number) {
        this.x = x;
        this.y = y;
        this.z = z;
      },
    };
    scale = {
      value: 1,
      setScalar(s: number) {
        this.value = s;
      },
    };
    constructor(geometry: MockPlaneGeometry, material: MockShaderMaterial) {
      this.geometry = geometry;
      this.material = material;
    }
  }

  class MockGroup {
    rotation = { x: 0, y: 0 };
    readonly children: unknown[] = [];
    add(obj: unknown): void {
      this.children.push(obj);
    }
  }

  class MockScene {
    readonly children: unknown[] = [];
    add(obj: unknown): void {
      this.children.push(obj);
    }
  }

  class MockPerspectiveCamera {
    fov: number;
    aspect: number;
    position = {
      x: 0,
      y: 0,
      z: 0,
      set(x: number, y: number, z: number) {
        this.x = x;
        this.y = y;
        this.z = z;
      },
    };
    constructor(fov = 28, aspect = 2) {
      this.fov = fov;
      this.aspect = aspect;
    }
    updateProjectionMatrix(): void {}
    updateMatrixWorld(): void {}
  }

  class MockWebGLRenderer {
    readonly domElement: HTMLCanvasElement;
    private width = 100;
    private height = 50;
    constructor() {
      if (options.throwOnRenderer) {
        throw new Error("WebGL context creation failed");
      }
      this.domElement = document.createElement("canvas");
    }
    setPixelRatio(ratio: number): void {
      setPixelRatioSpy(ratio);
    }
    setClearColor(): void {}
    setSize(w: number, h: number, updateStyle?: boolean): void {
      this.width = w;
      this.height = h;
      setSizeSpy(w, h, updateStyle);
    }
    getDrawingBufferSize(target: MockVector2): MockVector2 {
      return target.set(this.width, this.height);
    }
    render(): void {
      renderSpy();
    }
    dispose(): void {
      disposeSpy();
    }
    forceContextLoss(): void {
      forceContextLossSpy();
    }
  }

  const three: ThreeNamespace = {
    Vector2: MockVector2,
    Vector3: MockVector3,
    Color: MockColor,
    Sphere: MockSphere as unknown as ThreeNamespace["Sphere"],
    WebGLRenderer: MockWebGLRenderer,
    Scene: MockScene,
    PerspectiveCamera: MockPerspectiveCamera,
    Group: MockGroup,
    BufferGeometry: MockBufferGeometry as unknown as ThreeNamespace["BufferGeometry"],
    BufferAttribute: MockBufferAttribute,
    ShaderMaterial: MockShaderMaterial,
    Points: MockPoints as unknown as ThreeNamespace["Points"],
    PlaneGeometry: MockPlaneGeometry,
    Mesh: MockMesh as unknown as ThreeNamespace["Mesh"],
    DynamicDrawUsage: 35048,
    AdditiveBlending: 2,
    NormalBlending: 1,
    MathUtils: {
      degToRad: (deg: number) => (deg * Math.PI) / 180,
    },
  };

  return {
    three,
    spies: {
      disposeSpy,
      forceContextLossSpy,
      renderSpy,
      setPixelRatioSpy,
      setSizeSpy,
      geometryDisposeSpy,
      materialDisposeSpy,
    },
  };
}

it.each([60, 120, 144, 240])(
  "paces active signatures at 60 fps on a %i Hz clock and stops when idle",
  async (hz) => {
    const { three, spies } = createMockThree();
    const host = document.createElement("span");
    document.body.append(host);
    const queue = new Map<number, FrameRequestCallback>();
    let id = 0;
    let time = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((fn) => {
      queue.set(++id, fn);
      return id;
    });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((n) => {
      queue.delete(n);
    });
    const advance = (ms: number) => {
      time = ms;
      const callbacks = [...queue.values()];
      queue.clear();
      callbacks.forEach((fn) => fn(ms));
    };
    const space = await createCleSpaceFactory(() => three)(host, { count: 60 });
    try {
      if (!space) {
        throw new Error("no test stage");
      }
      space.set("think");
      spies.renderSpy.mockClear();
      for (let i = 1; i <= hz; i++) {
        advance(Math.round((i * 10000) / hz) / 10);
      }
      expect(spies.renderSpy.mock.calls.length).toBe(60);
      advance(1350);
      expect(spies.renderSpy.mock.calls.length).toBe(61);
      expect(space.clock).toBeCloseTo(1.05, 2);
      space.set("idle");
      for (let i = 1; i <= 180; i++) {
        advance(1350 + (i * 1000) / 60);
      }
      expect(queue.size).toBe(0);
    } finally {
      space?.dispose();
      host.remove();
      clock.mockRestore();
      request.mockRestore();
      cancel.mockRestore();
    }
  },
);

it("shares Three modules but never shares a renderer or its disposal across stage and engine", async () => {
  const { createCleStageThreeLoader } = await import("./cle-stage-boot.ts");
  const first = document.createElement("div");
  const second = document.createElement("div");
  document.body.append(first, second);
  const { three, spies } = createMockThree();
  const loader = vi.fn(async () => three);
  const target = { __pinkieLoadThree: loader };
  const stage = createCleSpaceFactory(createCleStageThreeLoader(target));
  const engine = createCleSpaceFactory(createCleStageThreeLoader(target));
  const [stageSpace, engineSpace] = await Promise.all([
    stage(first, { manual: true, count: 60 }),
    engine(second, { manual: true, count: 60 }),
  ]);
  try {
    expect(loader).toHaveBeenCalledTimes(1);
    expect(stageSpace).not.toBeNull();
    expect(engineSpace).not.toBeNull();
    expect(stageSpace?.renderer).not.toBe(engineSpace?.renderer);
    expect(first.querySelector("canvas")).not.toBe(second.querySelector("canvas"));
    stageSpace?.dispose();
    expect(spies.forceContextLossSpy).toHaveBeenCalledTimes(1);
    expect(first.querySelector("canvas")).toBeNull();
    expect(second.querySelector("canvas")).not.toBeNull();
    expect(engineSpace?.disposed).toBe(false);
    engineSpace?.dispose();
    expect(spies.forceContextLossSpy).toHaveBeenCalledTimes(2);
    expect(second.querySelector("canvas")).toBeNull();
  } finally {
    stageSpace?.dispose();
    engineSpace?.dispose();
    first.remove();
    second.remove();
  }
});
