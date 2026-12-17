// Ported from super-pinkie/ui/injections/laolao-game-world.js (K6-22b).
// Book of Ascension (gamemap): 3D popup book scene, flat SVG fallback map, node cards & navigation.

import type {
  StudyDeskViewContext,
  StudyGameFxSettings,
  StudyGameSceneHandle,
  StudyLoadoutApi,
  StudyModeBaseDeps,
  StudyThreeMaterialLike,
  StudyThreeObject3DLike,
  StudyThreeRendererLike,
  StudyThreeTextureLike,
  StudyThreeVector3Like,
  StudyViewRuntime,
  StudyWorldData,
  StudyWorldNode,
  StudyWorldRegion,
} from "./types.ts";

export const WORLD_NODE_STATES: Record<string, readonly [string, string]> = {
  fog: ["迷雾", "FOG"],
  explored: ["已探索", "EXPLORED"],
  lit: ["点亮", "LIT"],
  gold: ["金章", "GOLD"],
};

export const WORLD_GUARDIANS: Record<string, string> = {
  listening: "echo-bat",
  vocab: "block-golem",
  grammar: "ink-slime",
  reading: "bookworm",
  translation: "lost-crane",
  writing: "inkpot-imp",
};

export interface WorldLayoutSpot {
  node: StudyWorldNode;
  x: number;
  z: number;
}

export interface BookMarker {
  group: StudyThreeObject3DLike;
  disk?: StudyThreeObject3DLike;
  node?: StudyWorldNode;
  lift: number;
  path?: boolean;
}

export interface BookSceneInstance {
  opaque: boolean;
  animating: () => boolean;
  resize: (w: number, h: number) => void;
  update: (dt: number) => void;
  render: (renderer: StudyThreeRendererLike) => void;
  show: (region: StudyWorldRegion, opts?: { flip?: number }) => Promise<void>;
  pick: (x: number, y: number) => BookMarker | null;
  screenOf: (mk: BookMarker) => { x: number; y: number };
  markers: () => BookMarker[];
  hover: (x: number | null, y?: number) => BookMarker | null;
  focus: (mk: BookMarker | null) => Promise<void>;
  dispose: () => void;
}

export interface WorldMapPageHandle {
  handle: () => StudyGameSceneHandle<BookSceneInstance> | null;
  mode: () => "3d" | "flat";
  regions: StudyWorldRegion[];
  go: (index: number) => Promise<void>;
}

export interface WorldMapRuntime extends StudyViewRuntime {
  page?: WorldMapPageHandle;
}

export interface WorldModeDeps extends StudyModeBaseDeps {
  loadout?: StudyLoadoutApi | null;
  random?: () => number;
}

export function layoutWorldNodes(nodes: ReadonlyArray<StudyWorldNode>): WorldLayoutSpot[] {
  const n = Math.max(1, nodes.length);
  return nodes.map((node, i) => {
    const t = n === 1 ? 0.5 : i / (n - 1);
    return {
      node,
      x: -0.82 + 1.64 * t,
      z: 0.5 + 0.28 * Math.sin(t * Math.PI * 1.6 + 0.4),
    };
  });
}

export function computeFlatPinPosition(spot: { x: number; z: number }): [number, number] {
  return [500 + spot.x * 440, 150 + spot.z * 420];
}

export function resolveInitialRegionIndex(
  regions: ReadonlyArray<StudyWorldRegion>,
  savedRegionId?: string | null,
): number {
  if (!regions.length) {
    return 0;
  }
  if (savedRegionId !== undefined && savedRegionId !== null) {
    const found = regions.findIndex((r) => r.id === savedRegionId);
    return Math.max(0, found);
  }
  const firstOpen = regions.findIndex((r) => r.nodes.some((n) => n.state !== "gold"));
  return Math.max(0, firstOpen);
}

export function resolveInitialMapMode(
  localMode: unknown,
  fxSettings?: StudyGameFxSettings | null,
): "3d" | "flat" {
  if (localMode === "3d" || localMode === "flat") {
    return localMode;
  }
  return fxSettings?.book === "flat" || fxSettings?.tier === "quiet" ? "flat" : "3d";
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg) {
      return msg;
    }
  }
  return fallback;
}

export function createWorldMode(deps: WorldModeDeps = {}) {
  const doc = () => deps.document ?? document;
  const random = deps.random ?? Math.random;
  let bookSceneRegistered = false;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc().createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  function registerBookScene(): boolean {
    const engine = deps.fx;
    if (!engine?.registerScene || bookSceneRegistered) {
      return false;
    }
    bookSceneRegistered = true;

    engine.registerScene("book", async ({ THREE, host, opts }) => {
      const g = deps.game;
      const night = Boolean(opts.night);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
      const camHome = new THREE.Vector3(0, 6.15, 6.35);
      const lookHome = new THREE.Vector3(0, 0.8, -0.1);
      camera.position.copy(camHome);
      camera.lookAt(lookHome);

      const loader = new THREE.TextureLoader();
      const texCache = new Map<string, Promise<StudyThreeTextureLike | null>>();
      const tex = (url?: string | null): Promise<StudyThreeTextureLike | null> => {
        if (!url) {
          return Promise.resolve(null);
        }
        const cached = texCache.get(url);
        if (cached) {
          return cached;
        }
        const p = new Promise<StudyThreeTextureLike | null>((res) => {
          loader.load(
            url,
            (t) => {
              t.colorSpace = THREE.SRGBColorSpace;
              t.anisotropy = 8;
              res(t);
            },
            undefined,
            () => res(null),
          );
        });
        texCache.set(url, p);
        return p;
      };

      scene.background = new THREE.Color(night ? "#120d16" : "#e9ddd2");
      scene.fog = new THREE.Fog(scene.background, 9, 18);

      const deskMat = new THREE.MeshStandardMaterial({
        color: night ? "#2a1f2b" : "#d9c7b8",
        roughness: 0.85,
      });
      const deskPlane = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), deskMat);
      deskPlane.rotation.x = -Math.PI / 2;
      deskPlane.position.y = -0.08;
      deskPlane.receiveShadow = true;
      scene.add(deskPlane);

      const key = new THREE.SpotLight(
        night ? "#ffd6a8" : "#fff4e6",
        night ? 80 : 150,
        30,
        0.55,
        0.85,
        1.5,
      );
      key.position.set(-3.2, 7.5, 4.2);
      key.target.position.set(0, 0, 0);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.bias = -0.0006;
      key.shadow.normalBias = 0.02;
      key.shadow.radius = 5;
      scene.add(key, key.target);

      scene.add(
        new THREE.HemisphereLight(
          night ? "#5a4a78" : "#fff8f0",
          night ? "#140e18" : "#b9a08f",
          night ? 0.4 : 1.05,
        ),
      );
      const rim = new THREE.DirectionalLight(night ? "#8fa0ff" : "#ffe2c4", night ? 0.9 : 0.6);
      rim.position.set(4, 3, -5);
      scene.add(rim);

      const [pageTex, coverTex] = await Promise.all([
        tex(g?.art("world/book/page")),
        tex(g?.art("world/book/cover")),
      ]);
      const W = 3.2;
      const H = 2.2;
      const equippedCoverBoard = deps.loadout?.current("cover")?.board;
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(W * 2 + 0.22, 0.06, H + 0.2),
        new THREE.MeshStandardMaterial({
          color: equippedCoverBoard || (night ? "#3a1d2e" : "#6b2a45"),
          roughness: 0.55,
          map: equippedCoverBoard ? null : coverTex || null,
        }),
      );
      board.position.y = -0.05;
      board.castShadow = true;
      board.receiveShadow = true;
      scene.add(board);

      const pageGeo = (() => {
        const geo = new THREE.PlaneGeometry(W, H, 24, 1);
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const u = (x + W / 2) / W;
          pos.setZ(i, Math.sin(u * Math.PI) * 0.02 + (1 - u) ** 6 * 0.06);
        }
        geo.computeVertexNormals?.();
        return geo;
      })();
      const pageMat = new THREE.MeshStandardMaterial({
        color: "#fbf6ef",
        roughness: 0.92,
        map: pageTex || null,
      });
      const left = new THREE.Mesh(pageGeo, pageMat);
      left.rotation.x = -Math.PI / 2;
      left.position.set(-W / 2, 0.005, 0);
      left.scale.x = -1;
      left.receiveShadow = true;
      scene.add(left);
      const right = new THREE.Mesh(pageGeo, pageMat);
      right.rotation.x = -Math.PI / 2;
      right.position.set(W / 2, 0.005, 0);
      right.receiveShadow = true;
      scene.add(right);

      const gutter = new THREE.Mesh(
        new THREE.PlaneGeometry(0.18, H),
        new THREE.MeshBasicMaterial({
          color: "#000",
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
        }),
      );
      gutter.rotation.x = -Math.PI / 2;
      gutter.position.y = 0.012;
      scene.add(gutter);

      const layerGroup = new THREE.Group();
      scene.add(layerGroup);

      interface LayerUserData {
        mesh: StudyThreeObject3DLike & {
          geometry: { dispose?: () => void };
          material: StudyThreeMaterialLike;
          customDepthMaterial: StudyThreeMaterialLike;
        };
        depth: number;
        tilt: number;
        w: number;
        crop: number;
        maxH?: number;
      }

      const mkLayer = (spec: {
        w: number;
        z: number;
        x?: number;
        crop?: number;
        tilt?: number;
        depth: number;
        maxH?: number;
      }) => {
        const pivot = new THREE.Group();
        pivot.position.set(spec.x ?? 0, 0.02, spec.z);
        layerGroup.add(pivot);
        const mat = new THREE.MeshStandardMaterial({
          transparent: true,
          alphaTest: 0.5,
          roughness: 0.9,
          side: THREE.DoubleSide,
          color: "#ffffff",
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(spec.w, spec.w / 1.5), mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
          depthPacking: THREE.RGBADepthPacking,
          alphaTest: 0.5,
        });
        pivot.add(mesh);
        pivot.userData = {
          mesh,
          depth: spec.depth,
          tilt: spec.tilt ?? 0,
          w: spec.w,
          crop: spec.crop ?? 1,
          maxH: spec.maxH,
        };
        return pivot;
      };

      const boundsCache = new WeakMap<
        StudyThreeTextureLike,
        { v0: number; v1: number; aspect: number }
      >();
      function alphaBounds(t: StudyThreeTextureLike) {
        const cached = boundsCache.get(t);
        if (cached) {
          return cached;
        }
        let out = { v0: 0, v1: 1, aspect: 1.5 };
        try {
          const img = t.image;
          if (img && img.width > 0 && img.height > 0) {
            const cw = 96;
            const ch = Math.max(8, Math.round((96 * img.height) / img.width));
            const c = doc().createElement("canvas");
            c.width = cw;
            c.height = ch;
            const x = c.getContext("2d", { willReadFrequently: true });
            if (x) {
              x.drawImage(img, 0, 0, cw, ch);
              const d = x.getImageData(0, 0, cw, ch).data;
              let top = -1;
              let bot = -1;
              for (let y = 0; y < ch; y++) {
                let n = 0;
                for (let k = 0; k < cw; k++) {
                  if (d[(y * cw + k) * 4 + 3] > 128) {
                    n++;
                  }
                }
                if (n > 1) {
                  if (top < 0) {
                    top = y;
                  }
                  bot = y;
                }
              }
              if (top >= 0) {
                out = {
                  v0: Math.max(0, 1 - (bot + 1) / ch),
                  v1: Math.min(1, 1 - top / ch + 1 / ch),
                  aspect: img.width / img.height,
                };
              }
            }
          }
        } catch {
          // Canvas readback unavailable: use full texture
        }
        boundsCache.set(t, out);
        return out;
      }

      function fitLayer(layer: StudyThreeObject3DLike, t: StudyThreeTextureLike | null) {
        if (!t) {
          return;
        }
        const data = layer.userData as unknown as LayerUserData;
        const maxH = data.maxH ?? 9;
        let width = data.w;
        const b = alphaBounds(t);
        const v0 = b.v0;
        const v1 = data.crop < 1 ? Math.min(b.v1, v0 + data.crop) : b.v1;
        let height = (width / b.aspect) * (v1 - v0);
        if (height > maxH) {
          width *= maxH / height;
          height = maxH;
        }
        const geo = new THREE.PlaneGeometry(width, height);
        const uv = geo.attributes.uv;
        for (let i = 0; i < uv.count; i++) {
          uv.setY(i, v0 + uv.getY(i) * (v1 - v0));
        }
        data.mesh.geometry.dispose?.();
        data.mesh.geometry = geo;
        data.mesh.position.y = height / 2;
      }

      const base = new THREE.Mesh(
        new THREE.PlaneGeometry(H * 0.96 * 1.5 * 1.18, H * 0.96),
        new THREE.MeshStandardMaterial({ transparent: true, alphaTest: 0.4, roughness: 0.95 }),
      );
      base.rotation.x = -Math.PI / 2;
      base.position.set(0, 0.07, 0.02);
      base.receiveShadow = true;
      scene.add(base);

      const bg = mkLayer({ w: W * 2 * 0.84, z: -H * 0.5, tilt: 0.2, depth: 0, maxH: 2.3 });
      const mg = mkLayer({
        w: W * 0.92,
        x: W * 0.5,
        z: -H * 0.34,
        tilt: 0.08,
        depth: 1,
        maxH: 1.9,
      });
      const fg = mkLayer({ w: W * 2 * 0.98, z: H * 0.52, crop: 0.17, tilt: -0.18, depth: 2 });
      const folded = () => (-Math.PI / 2) * 0.985;
      const standing = (l: StudyThreeObject3DLike) =>
        -(l.userData as unknown as LayerUserData).tilt;

      const nodeGroup = new THREE.Group();
      scene.add(nodeGroup);

      const haloC = doc().createElement("canvas");
      haloC.width = 128;
      haloC.height = 128;
      {
        const hx = haloC.getContext("2d");
        if (hx) {
          const gr = hx.createRadialGradient(64, 64, 0, 64, 64, 64);
          gr.addColorStop(0, "rgba(255,255,255,1)");
          gr.addColorStop(0.3, "rgba(255,255,255,.4)");
          gr.addColorStop(1, "rgba(255,255,255,0)");
          hx.fillStyle = gr;
          hx.fillRect(0, 0, 128, 128);
        }
      }
      const haloTex = new THREE.CanvasTexture(haloC);

      const fogC = doc().createElement("canvas");
      fogC.width = 128;
      fogC.height = 128;
      {
        const fxCtx = fogC.getContext("2d");
        if (fxCtx) {
          for (let i = 0; i < 14; i++) {
            const gx = 64 + (random() - 0.5) * 60;
            const gy = 64 + (random() - 0.5) * 40;
            const rad = 20 + random() * 26;
            const gr = fxCtx.createRadialGradient(gx, gy, 0, gx, gy, rad);
            gr.addColorStop(0, "rgba(255,255,255,.35)");
            gr.addColorStop(1, "rgba(255,255,255,0)");
            fxCtx.fillStyle = gr;
            fxCtx.fillRect(0, 0, 128, 128);
          }
        }
      }
      const fogTex = new THREE.CanvasTexture(fogC);

      const palette = (opts.palette as readonly string[] | undefined) || [
        "#F7A8C8",
        "#DB1F74",
        "#FFE36E",
      ];

      function tokenTexture(label: string, state: string): StudyThreeTextureLike {
        const c = doc().createElement("canvas");
        c.width = 128;
        c.height = 128;
        const x = c.getContext("2d");
        if (x) {
          const fills: Record<string, string> = {
            fog: "#cfc8c2",
            explored: "#fbf6ee",
            lit: "#fff3f8",
            gold: "#f6e2b0",
          };
          x.fillStyle = fills[state] || "#fbf6ee";
          x.beginPath();
          x.arc(64, 64, 60, 0, Math.PI * 2);
          x.fill();
          x.strokeStyle =
            state === "gold" ? "#a87a2c" : state === "lit" ? palette[1] : "rgba(58,42,53,.55)";
          x.lineWidth = 3;
          x.beginPath();
          x.arc(64, 64, 52, 0, Math.PI * 2);
          x.stroke();
          x.lineWidth = 1;
          x.beginPath();
          x.arc(64, 64, 46, 0, Math.PI * 2);
          x.stroke();
          x.fillStyle = state === "fog" ? "rgba(58,42,53,.45)" : "#2e2236";
          x.font = '900 52px "Songti SC","STSong","Noto Serif SC",serif';
          x.textAlign = "center";
          x.textBaseline = "middle";
          x.fillText(label, 64, 68);
        }
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
      }

      const markers: BookMarker[] = [];
      const metalGold = new THREE.MeshStandardMaterial({
        color: "#e2bd72",
        metalness: 0.55,
        roughness: 0.32,
        emissive: new THREE.Color("#5a3c10"),
        emissiveIntensity: 0.35,
      });
      const pinMat = new THREE.MeshStandardMaterial({ color: "#3a2a35", roughness: 0.5 });
      const ivory = new THREE.MeshStandardMaterial({ color: "#efe6da", roughness: 0.8 });
      const shared = new Set<StudyThreeMaterialLike>([metalGold, pinMat, ivory]);

      function clearNodes() {
        for (const m of markers) {
          nodeGroup.remove(m.group);
          m.group.traverse((o) => {
            o.geometry?.dispose?.();
            const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
            for (const mat of mats) {
              if (shared.has(mat)) {
                continue;
              }
              if (mat.userData?.ownMap) {
                mat.map?.dispose?.();
              }
              mat.dispose?.();
            }
          });
        }
        markers.length = 0;
      }

      async function buildNodes(region: StudyWorldRegion) {
        clearNodes();
        const spots = layoutWorldNodes(region.nodes || []);
        const pathGroup = new THREE.Group();
        nodeGroup.add(pathGroup);
        markers.push({ group: pathGroup, path: true, lift: 0 });
        for (let i = 0; i < spots.length - 1; i++) {
          const a = spots[i];
          const b = spots[i + 1];
          for (let k = 1; k < 7; k++) {
            const t = k / 7;
            const d = new THREE.Mesh(
              new THREE.CircleGeometry(0.018, 10),
              new THREE.MeshBasicMaterial({ color: "#3a2a35", transparent: true, opacity: 0.45 }),
            );
            d.rotation.x = -Math.PI / 2;
            d.position.set(
              (a.x + (b.x - a.x) * t) * W,
              0.076,
              (a.z + (b.z - a.z) * t - 0.5) * H * 0.9,
            );
            pathGroup.add(d);
          }
        }
        for (const [i, spot] of spots.entries()) {
          const n = spot.node;
          const grp = new THREE.Group();
          grp.position.set(spot.x * W, 0, (spot.z - 0.5) * H * 0.9);
          grp.userData.node = n;
          nodeGroup.add(grp);
          const isGuard = n.kind === "guard" || n.kind === "boss";
          const r0 = isGuard ? 0.27 : 0.22;
          const disk = new THREE.Group();
          disk.position.y = 0.46;
          disk.rotation.x = -0.5;
          grp.add(disk);

          const rimMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(r0, r0, 0.035, 48),
            n.state === "gold" ? metalGold : ivory,
          );
          rimMesh.rotation.x = Math.PI / 2;
          rimMesh.castShadow = true;
          disk.add(rimMesh);

          const faceMat = new THREE.MeshStandardMaterial({
            map: tokenTexture(isGuard ? "守" : String(i + 1), n.state),
            roughness: 0.65,
            emissive: n.state === "lit" ? new THREE.Color(palette[1]) : new THREE.Color(0),
            emissiveIntensity: n.state === "lit" ? 0.1 : 0,
          });
          faceMat.userData = { ownMap: true };
          const face = new THREE.Mesh(new THREE.CircleGeometry(r0 * 0.93, 48), faceMat);
          face.position.z = 0.019;
          disk.add(face);

          const back = new THREE.Mesh(new THREE.CircleGeometry(r0 * 0.93, 32), ivory);
          back.rotation.y = Math.PI;
          back.position.z = -0.019;
          disk.add(back);
          disk.userData.hit = [rimMesh, face];

          const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.46, 8), pinMat);
          pin.position.y = 0.23;
          pin.castShadow = true;
          grp.add(pin);
          const foot = new THREE.Mesh(new THREE.CircleGeometry(0.07, 20), pinMat);
          foot.rotation.x = -Math.PI / 2;
          foot.position.y = 0.075;
          grp.add(foot);

          if (n.state === "lit" || n.state === "gold") {
            const h = new THREE.Sprite(
              new THREE.SpriteMaterial({
                map: haloTex,
                color: n.state === "gold" ? "#ffd88a" : palette[0],
                transparent: true,
                opacity: night ? (n.state === "gold" ? 0.9 : 0.7) : n.state === "gold" ? 0.55 : 0.4,
                blending: night ? THREE.AdditiveBlending : THREE.NormalBlending,
                depthWrite: false,
              }),
            );
            h.scale.setScalar(isGuard ? 0.9 : 0.7);
            h.position.y = 0.46;
            h.position.z = -0.04;
            grp.add(h);
          }

          const fade = n.state === "fog" ? 0.85 : Math.max(0, Math.min(1, n.fade || 0));
          if (fade > 0.05) {
            const fogSprite = new THREE.Sprite(
              new THREE.SpriteMaterial({
                map: fogTex,
                color: night ? "#9a90b0" : "#d9d2dc",
                transparent: true,
                opacity: 0.2 + fade * 0.5,
                depthWrite: false,
              }),
            );
            fogSprite.scale.set(1.3, 0.62, 1);
            fogSprite.position.y = 0.22;
            grp.add(fogSprite);
          }

          if ((n.monsters || 0) > 0) {
            const sp = WORLD_GUARDIANS[region.id] || "fog-puff";
            const mt = await tex(g?.art(`monster/${sp}`));
            if (mt) {
              const mon = new THREE.Sprite(
                new THREE.SpriteMaterial({ map: mt, transparent: true, alphaTest: 0.4 }),
              );
              mon.scale.setScalar(0.42);
              mon.position.set(0.3, 0.23, 0.05);
              grp.add(mon);
            }
          }

          if ((n.due || 0) > 0) {
            const dot = new THREE.Mesh(
              new THREE.SphereGeometry(0.04, 12, 8),
              new THREE.MeshBasicMaterial({ color: "#d2405c" }),
            );
            dot.position.set(r0 * 0.78, 0.46 + r0 * 0.7, 0.03);
            grp.add(dot);
          }
          markers.push({ group: grp, disk, node: n, lift: 0 });
        }
      }

      interface TweenTask {
        t0: number;
        dur: number;
        fn: (k: number) => void;
        res: () => void;
      }
      const tasks: TweenTask[] = [];
      let time = 0;
      let dustUntil = 0;
      let hover: BookMarker | null = null;
      let lookTarget: StudyThreeVector3Like = lookHome.clone();

      const ease = {
        out: (k: number) => 1 - (1 - k) ** 4,
        io: (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2),
      };

      function tween(dur: number, fn: (k: number) => void, delay = 0): Promise<void> {
        return new Promise((res) => {
          tasks.push({ t0: time + delay, dur, fn, res });
          deps.fx?.kick?.();
        });
      }

      const dust = (() => {
        const count = 70;
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(count * 3);
        const seed: number[] = [];
        for (let i = 0; i < count; i++) {
          pos[i * 3] = (random() - 0.5) * 6;
          pos[i * 3 + 1] = random() * 2.2;
          pos[i * 3 + 2] = (random() - 0.5) * 3;
          seed.push(random() * 10);
        }
        geo.setAttribute?.("position", new THREE.BufferAttribute(pos, 3));
        const m = new THREE.Points(
          geo,
          new THREE.PointsMaterial({
            map: haloTex,
            size: 0.05,
            color: night ? "#ffd9a0" : "#fff6e0",
            transparent: true,
            opacity: night ? 0.8 : 0.55,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        m.userData.seed = seed;
        scene.add(m);
        return m;
      })();

      let current: StudyWorldRegion | null = null;
      async function show(region: StudyWorldRegion, showOpts: { flip?: number } = {}) {
        const flip = showOpts.flip ?? 0;
        const urls = ["base", "bg", "mg", "fg"].map((k) =>
          g?.art(`${region.art || `world/pretco-b/${region.id}`}/${k}`),
        );
        const loaded = Promise.all(urls.map(tex));
        if (current) {
          const old = markers.filter((m) => !m.path);
          await tween(0.42, (k) => {
            for (const l of [fg, mg, bg]) {
              l.rotation.x = standing(l) + (folded() - standing(l)) * ease.io(k);
            }
            base.material.opacity = 1 - k;
            for (const m of old) {
              m.group.scale.setScalar(Math.max(0.001, 1 - ease.out(Math.min(1, k * 2))));
            }
            for (const m of markers) {
              if (m.path) {
                m.group.visible = k < 0.3;
              }
            }
          });
          if (flip) {
            const leaf = new THREE.Mesh(pageGeo, pageMat);
            leaf.receiveShadow = true;
            const piv = new THREE.Group();
            piv.add(leaf);
            leaf.rotation.x = -Math.PI / 2;
            leaf.position.x = flip > 0 ? W / 2 : -W / 2;
            if (flip < 0) {
              leaf.scale.x = -1;
            }
            piv.position.y = 0.03;
            scene.add(piv);
            await tween(0.55, (k) => {
              piv.rotation.z = (flip > 0 ? 1 : -1) * Math.PI * ease.io(k);
            });
            scene.remove(piv);
          }
        } else {
          for (const l of [fg, mg, bg]) {
            l.rotation.x = folded();
          }
        }
        const [tb, tbg, tmg, tfg] = await loaded;
        current = region;
        base.material.map = tb || pageTex;
        base.material.opacity = 0;
        base.material.needsUpdate = true;
        base.visible = Boolean(tb);
        const layerPairs: ReadonlyArray<
          readonly [StudyThreeObject3DLike, StudyThreeTextureLike | null]
        > = [
          [bg, tbg],
          [mg, tmg],
          [fg, tfg],
        ];
        for (const [l, t] of layerPairs) {
          const data = l.userData as unknown as LayerUserData;
          fitLayer(l, t);
          data.mesh.material.map = t;
          data.mesh.customDepthMaterial.map = t;
          data.mesh.material.needsUpdate = true;
          data.mesh.customDepthMaterial.needsUpdate = true;
          l.visible = Boolean(t);
        }
        await buildNodes(region);
        for (const mk of markers) {
          if (!mk.path) {
            mk.group.scale.setScalar(0.001);
          }
        }
        dustUntil = time + 6;
        const up = [bg, mg, fg].map((l, i) =>
          tween(
            0.8,
            (k) => {
              l.rotation.x = folded() + (standing(l) - folded()) * ease.out(k);
            },
            i * 0.12,
          ),
        );
        void tween(0.5, (k) => {
          base.material.opacity = k;
        });
        await Promise.all(up);
        await Promise.all(
          markers
            .filter((m) => !m.path)
            .map((m, i) =>
              tween(
                0.45,
                (k) => {
                  m.group.scale.setScalar(Math.max(0.001, ease.out(k)));
                },
                i * 0.07,
              ),
            ),
        );
      }

      const ray = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      function pick(x: number, y: number): BookMarker | null {
        const r = host.getBoundingClientRect();
        ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        const targets = markers
          .filter((m) => !m.path && m.disk)
          .flatMap((m) => (m.disk?.userData.hit as StudyThreeObject3DLike[]) || []);
        const hits = ray.intersectObjects(targets, false);
        if (!hits.length) {
          return null;
        }
        const hitObj = hits[0].object;
        return (
          markers.find((m) => {
            const hitList = m.disk?.userData.hit;
            return (
              !m.path &&
              Array.isArray(hitList) &&
              (hitList as StudyThreeObject3DLike[]).includes(hitObj)
            );
          }) ?? null
        );
      }

      function screenOf(mk: BookMarker): { x: number; y: number } {
        const v = new THREE.Vector3();
        mk.disk?.getWorldPosition(v);
        v.project(camera);
        const r = host.getBoundingClientRect();
        return {
          x: r.left + ((v.x + 1) / 2) * r.width,
          y: r.top + ((1 - v.y) / 2) * r.height,
        };
      }

      const inst: BookSceneInstance = {
        opaque: false,
        animating: () => tasks.length > 0 || time < dustUntil,
        resize(w: number, h: number) {
          camera.aspect = w / h;
          camera.fov = w / h < 1.25 ? 40 : 30;
          camera.updateProjectionMatrix();
        },
        update(dt: number) {
          time += dt;
          for (let i = tasks.length - 1; i >= 0; i--) {
            const t = tasks[i];
            if (time < t.t0) {
              continue;
            }
            const k = Math.min(1, (time - t.t0) / t.dur);
            t.fn(k);
            if (k >= 1) {
              tasks.splice(i, 1);
              t.res();
            }
          }
          if (time < dustUntil) {
            const p = dust.geometry.attributes.position;
            const s = (dust.userData.seed as number[]) || [];
            for (let i = 0; i < p.count; i++) {
              p.setY(i, (p.getY(i) + dt * 0.05) % 2.2);
              p.setX(i, p.getX(i) + Math.sin(time * 0.6 + (s[i] ?? 0)) * dt * 0.03);
            }
            p.needsUpdate = true;
            dust.material.opacity = (night ? 0.8 : 0.55) * Math.min(1, (dustUntil - time) / 1.5);
          }
          for (const m of markers) {
            if (!m.path && m.disk) {
              const want = m === hover ? 1 : 0;
              m.lift += (want - m.lift) * Math.min(1, dt * 12);
              m.disk.position.y = 0.46 + m.lift * 0.08;
              m.disk.rotation.y = m.lift * 0.35;
            }
          }
        },
        render(r: StudyThreeRendererLike) {
          const prev = {
            tm: r.toneMapping,
            cs: r.outputColorSpace,
            sh: r.shadowMap.enabled,
            ex: r.toneMappingExposure,
          };
          r.toneMapping = THREE.ACESFilmicToneMapping;
          r.toneMappingExposure = night ? 1 : 1.12;
          r.outputColorSpace = THREE.SRGBColorSpace;
          r.shadowMap.enabled = true;
          r.shadowMap.type = THREE.PCFShadowMap;
          r.render(scene, camera);
          r.toneMapping = prev.tm;
          r.outputColorSpace = prev.cs;
          r.shadowMap.enabled = prev.sh;
          r.toneMappingExposure = prev.ex;
        },
        show,
        pick,
        screenOf,
        markers: () => markers.filter((m) => !m.path),
        hover(x: number | null, y = 0) {
          const m = x === null ? null : pick(x, y);
          if (m !== hover) {
            hover = m;
            dustUntil = Math.max(dustUntil, time + 0.6);
            deps.fx?.kick?.();
          }
          return m;
        },
        async focus(mk: BookMarker | null) {
          const from = camera.position.clone();
          const np = mk ? mk.group.position : null;
          const to = np ? camHome.clone().lerp(new THREE.Vector3(np.x, 0.5, np.z), 0.22) : camHome;
          const lf = new THREE.Vector3();
          const lt = np ? lookHome.clone().lerp(new THREE.Vector3(np.x, 0.4, np.z), 0.3) : lookHome;
          const look0 = lookTarget.clone();
          await tween(0.6, (k) => {
            const e = ease.out(k);
            camera.position.lerpVectors(from, to, e);
            lf.lerpVectors(look0, lt, e);
            camera.lookAt(lf);
          });
          lookTarget = lt.clone();
        },
        dispose() {
          clearNodes();
          for (const p of texCache.values()) {
            void p.then((t) => t?.dispose?.());
          }
          haloTex.dispose?.();
          fogTex.dispose?.();
          scene.traverse((o) => {
            o.geometry?.dispose?.();
            const m = o.material;
            const list = Array.isArray(m) ? m : m ? [m] : [];
            for (const x of list) {
              x.dispose?.();
            }
          });
        },
      };
      inst.resize(host.clientWidth || 900, host.clientHeight || 600);
      return inst;
    });
    return true;
  }

  function flatMap(
    box: HTMLElement,
    region: StudyWorldRegion,
    onPick: (
      node: StudyWorldNode,
      rect: { left: number; top: number; width: number; height: number },
      trigger: HTMLButtonElement,
    ) => void,
  ): void {
    box.replaceChildren();
    const g = deps.game;
    const baseArt = region.art || `world/pretco-b/${region.id}`;
    const art = g?.art(`${baseArt}/base`) || g?.art(`${baseArt}/bg`);
    const outer = el("div", "pkw-flat");
    const wrap = el("div", "pkw-flat__box");
    outer.append(wrap);
    if (art) {
      const img = el("img", "pkw-flat__art");
      img.src = art;
      img.alt = "";
      wrap.append(img);
    }

    const spots = layoutWorldNodes(region.nodes || []);
    const svg = doc().createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 1000 667");
    svg.classList.add("pkw-flat__svg");

    let d = "";
    spots.forEach((s, i) => {
      const [x, y] = computeFlatPinPosition(s);
      d += `${i ? " L" : "M"}${x} ${y}`;
    });
    svg.innerHTML = `<path d="${d}" class="pkw-path"/>`;
    wrap.append(svg);

    spots.forEach((s, i) => {
      const [x, y] = computeFlatPinPosition(s);
      const n = s.node;
      const b = el("button", "pkw-pin");
      b.type = "button";
      b.dataset.state = n.state;
      b.dataset.kind = n.kind || "";
      b.style.left = `${x / 10}%`;
      b.style.top = `${y / 6.67}%`;
      b.style.setProperty("--fade", String(n.state === "fog" ? 0.8 : n.fade || 0));
      b.append(
        el("b", "", n.kind === "guard" || n.kind === "boss" ? "守" : String(i + 1)),
        el("span", "pkw-pin__name", n.name),
      );
      if ((n.monsters || 0) > 0) {
        b.append(el("em", "pkw-pin__mon", `${n.monsters}`));
      }
      if ((n.due || 0) > 0) {
        b.append(el("i", "pkw-pin__due"));
      }
      b.setAttribute(
        "aria-label",
        `${n.name} · ${WORLD_NODE_STATES[n.state]?.[0] || ""}${n.due ? ` · ${n.due} 张到期` : ""}${n.monsters ? ` · ${n.monsters} 只错题怪` : ""}`,
      );
      b.addEventListener("click", () => onPick(n, b.getBoundingClientRect(), b));
      wrap.append(b);
    });
    box.append(outer);
  }

  async function mountMap(
    host: HTMLElement,
    ctx: StudyDeskViewContext = {},
  ): Promise<WorldMapRuntime | void> {
    host.classList.add("pkw-page");
    const g = deps.game;
    const local = ctx.local?.() || {};

    const head = el("header", "pkb-page__head pks-head");
    const x = el("button", "pkb-x", "×");
    x.type = "button";
    x.setAttribute("aria-label", g?.backLabel?.() || "回营地");
    x.addEventListener("click", () => {
      if (g?.goBack) {
        g.goBack();
      } else {
        deps.desk?.go("today");
      }
    });
    const t = el("div");
    const title = el("h2", "", "上岸之书");
    t.append(el("small", "pkb-kicker", "ATLAS · VOLUME I"), title);
    const hudBox = el("div", "pkb-page__hud");
    head.append(x, t, hudBox);
    host.append(head);

    const bar = el("div", "pkw-bar");
    const tabs = el("nav", "pkw-tabs");
    tabs.setAttribute("aria-label", "区域");
    const modeSeg = el("div", "pkg-seg pkw-mode");
    bar.append(tabs, modeSeg);
    host.append(bar);

    const stage = el("div", "pkw-stage");
    const canvasHost = el("div", "pkw-canvas");
    const flatHost = el("div", "pkw-flathost");
    const card = el("div", "pkw-card");
    card.hidden = true;
    stage.append(canvasHost, flatHost, card);
    host.append(stage);

    const legend = el("div", "pkw-legend");
    for (const [k, [zh]] of Object.entries(WORLD_NODE_STATES)) {
      const s = el("span");
      s.dataset.state = k;
      s.append(el("i"), doc().createTextNode(zh));
      legend.append(s);
    }
    legend.append(
      el("span", "pkw-legend__fade", "起雾 = 该浇水了"),
      el("span", "pkw-legend__mon", "小怪 = 错题怪占着"),
    );
    host.append(legend);

    if (!g) {
      stage.replaceChildren(el("p", "pkb-empty", "地图打不开"));
      return;
    }

    try {
      await Promise.all([g.manifest(), g.forms(), g.state()]);
      g.hud(hudBox, { compact: true });
    } catch {
      // HUD is optional
    }

    let world: StudyWorldData;
    try {
      world = await g.call<StudyWorldData>("world", { exam: "pretco-b" });
    } catch (e) {
      stage.replaceChildren(el("p", "pkb-empty", errorMessage(e, "地图打不开")));
      return;
    }
    if (!host.isConnected) {
      return;
    }

    const regions = (world.regions || []).toSorted((a, b) => a.order - b.order);
    title.textContent = world.title || "上岸之书";
    if (!regions.length) {
      stage.replaceChildren(el("div", "pkw-planning", "碧琪在规划路线…"));
      return;
    }
    if (world.status === "generating") {
      bar.append(el("span", "pkw-gen", "碧琪在按你的生词和错题重排路线，好了会自动换上"));
    }

    let idx = resolveInitialRegionIndex(
      regions,
      typeof local.mapRegion === "string" ? local.mapRegion : null,
    );
    const fxs = deps.fx?.settings?.() || {};
    let mode: "3d" | "flat" = resolveInitialMapMode(local.mapMode, fxs);
    let handle: StudyGameSceneHandle<BookSceneInstance> | null = null;

    let cardTrigger: HTMLButtonElement | undefined;
    function closeCard(restoreFocus = false) {
      card.hidden = true;
      void handle?.instance?.focus(null);
      if (restoreFocus) {
        const target =
          cardTrigger ?? modeSeg.querySelector<HTMLButtonElement>('button[aria-selected="true"]');
        target?.focus({ preventScroll: true });
      }
      cardTrigger = undefined;
    }

    function openCard(
      n: StudyWorldNode,
      rect: { left: number; top: number; width: number; height: number },
      trigger?: HTMLButtonElement,
    ) {
      cardTrigger = trigger;
      card.replaceChildren();
      card.dataset.state = n.state;
      const sr = stage.getBoundingClientRect();
      card.append(
        el(
          "small",
          "pkb-kicker",
          `${WORLD_NODE_STATES[n.state]?.[1] || ""} · ${regions[idx].name}`,
        ),
        el("h3", "", n.name),
        el("p", "pkw-card__sum", n.summary || ""),
      );
      const meta = el("div", "pkw-card__meta");
      meta.append(el("span", "", WORLD_NODE_STATES[n.state]?.[0] || ""));
      if (n.due) {
        meta.append(el("span", "is-due", `${n.due} 张到期`));
      }
      if (n.monsters) {
        meta.append(el("span", "is-mon", `${n.monsters} 只错题怪`));
      }
      if ((n.fade || 0) > 0.3) {
        meta.append(el("span", "", "这片该浇水了"));
      }
      card.append(meta);

      const act = el("div", "pkw-card__act");
      const addAction = (label: string, actionMode: string, primary: boolean) => {
        const b = el("button", primary ? "pkg-btn" : "pks-pull pkw-btn", label);
        b.type = "button";
        b.addEventListener("click", () => {
          void g!.startNode(n, actionMode, b);
        });
        act.append(b);
      };
      if (n.kind === "guard" || n.kind === "boss") {
        addAction("守关", "guard", true);
      } else {
        addAction(n.state === "fog" ? "学" : "再学一遍", "learn", n.state === "fog");
        addAction("背", "drill", n.state !== "fog");
      }

      const close = el("button", "pkb-x pkw-card__x", "×");
      close.type = "button";
      close.setAttribute("aria-label", "关上");
      close.addEventListener("click", () => closeCard(true));
      card.append(act, close);
      card.style.setProperty("--pkw-card-x", `${rect.left - sr.left + rect.width / 2 + 52}px`);
      card.style.setProperty("--pkw-card-y", `${rect.top - sr.top - 40}px`);
      card.hidden = false;
      (act.querySelector<HTMLButtonElement>(".pkg-btn") ?? close).focus({ preventScroll: true });
    }

    async function go(i: number) {
      if (i === idx && (handle || mode === "flat")) {
        return;
      }
      const dir = Math.sign(i - idx);
      idx = i;
      local.mapRegion = regions[i].id;
      tabs.querySelectorAll(".pkw-tab").forEach((b, k) => {
        b.setAttribute("aria-selected", String(k === i));
      });
      card.hidden = true;
      cardTrigger = undefined;
      if (mode === "3d" && handle?.instance) {
        await handle.instance.focus(null);
        void handle.instance.show(regions[i], { flip: dir });
      } else {
        flatMap(flatHost, regions[i], openCard);
      }
    }

    async function apply(): Promise<void> {
      card.hidden = true;
      cardTrigger = undefined;
      if (mode === "3d") {
        registerBookScene();
        flatHost.hidden = true;
        canvasHost.hidden = false;
        canvasHost.dataset.loading = "1";
        try {
          const deskRoot = deps.desk?.rootElement?.() ?? doc().getElementById("pinkie-study-desk");
          handle = deps.fx?.scene
            ? await deps.fx.scene<BookSceneInstance>("book", {
                host: canvasHost,
                palette: g!.equippedForm()?.palette,
                night: deskRoot?.dataset.theme === "night",
              })
            : null;
        } catch {
          handle = null;
        }
        delete canvasHost.dataset.loading;
        if (!handle?.instance) {
          mode = "flat";
          for (const b of modeSeg.querySelectorAll("button")) {
            b.setAttribute("aria-selected", String(b.textContent === "平面"));
          }
          await apply();
          return;
        }
        await handle.instance.show(regions[idx]);
      } else {
        handle?.close?.();
        handle = null;
        canvasHost.hidden = true;
        flatHost.hidden = false;
        flatMap(flatHost, regions[idx], openCard);
      }
    }

    const modeSpecs: ReadonlyArray<readonly ["3d" | "flat", string]> = [
      ["3d", "立体"],
      ["flat", "平面"],
    ];
    for (const [id, label] of modeSpecs) {
      const b = el("button", "", label);
      b.type = "button";
      b.setAttribute("aria-selected", String(id === mode));
      b.addEventListener("click", () => {
        if (mode === id) {
          return;
        }
        mode = id;
        local.mapMode = id;
        for (const btnNode of modeSeg.querySelectorAll("button")) {
          btnNode.setAttribute("aria-selected", String(btnNode === b));
        }
        void apply();
      });
      modeSeg.append(b);
    }

    regions.forEach((r, i) => {
      const lit = r.nodes.filter((n) => n.state === "lit" || n.state === "gold").length;
      const b = el("button", "pkw-tab");
      b.type = "button";
      b.setAttribute("aria-selected", String(i === idx));
      b.append(
        el("small", "", `0${i + 1}`),
        el("b", "", r.name),
        el("em", "pkg-num", `${lit}/${r.nodes.length}`),
      );
      if (r.nodes.some((n) => (n.monsters || 0) > 0)) {
        b.dataset.mon = "1";
      }
      if (r.nodes.some((n) => (n.due || 0) > 0)) {
        b.dataset.due = "1";
      }
      b.addEventListener("click", () => {
        void go(i);
      });
      tabs.append(b);
    });

    canvasHost.addEventListener("pointermove", (e) => {
      if (!handle?.instance) {
        return;
      }
      const m = handle.instance.hover(e.clientX, e.clientY);
      canvasHost.style.cursor = m ? "pointer" : "";
    });
    canvasHost.addEventListener("pointerleave", () => {
      handle?.instance?.hover(null);
    });
    canvasHost.addEventListener("click", (e) => {
      if (!handle?.instance) {
        return;
      }
      const inst = handle.instance;
      const m = inst.pick(e.clientX, e.clientY);
      if (!m || !m.node) {
        closeCard();
        return;
      }
      const pickedNode = m.node;
      void (async () => {
        await inst.focus(m);
        const p = inst.screenOf(m);
        openCard(pickedNode, { left: p.x - 10, top: p.y - 10, width: 20, height: 20 });
        try {
          deps.fx?.sfx?.("sparkle");
        } catch {
          // Ignore sfx error
        }
      })();
    });

    await apply();

    return {
      page: {
        handle: () => handle,
        mode: () => mode,
        regions,
        go,
      },
      unmount() {
        handle?.close?.();
      },
      keydown(e: KeyboardEvent) {
        if (e.key === "Escape" && !card.hidden) {
          e.preventDefault();
          closeCard(true);
          return;
        }
        if (e.key === "ArrowRight") {
          void go(Math.min(regions.length - 1, idx + 1));
        }
        if (e.key === "ArrowLeft") {
          void go(Math.max(0, idx - 1));
        }
      },
    };
  }

  function register(): boolean {
    const d = deps.desk;
    if (!d?.registerView) {
      return false;
    }
    d.registerView("gamemap", {
      title: "上岸之书",
      wide: true,
      mount: (h, c) => mountMap(h, c),
    });
    registerBookScene();
    return true;
  }

  return {
    layout: layoutWorldNodes,
    flatMap,
    mountMap,
    registerBookScene,
    register,
  };
}
