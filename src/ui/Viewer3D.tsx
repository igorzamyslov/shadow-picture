/**
 * The object in 3D: solids standing on the board, the bulb at its true size,
 * and the board carrying the rendered soft shadow.
 *
 * Showing the bulb at its real diameter is not decoration — its size is what
 * sets the whole design, and seeing a 60 mm globe fill the space between the
 * pieces explains the blur figures better than any readout.
 */

import { type JSX, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshBuilder, type TriangleMesh, mergeMeshes, triangulate } from '../core/mesh';
import { crossSectionAt } from '../core/shadow';
import { clusterExtent } from '../core/solve';
import { type Assembly, type Piece, type SceneConfig } from '../core/types';

export interface Viewer3DProps {
  readonly assembly: Assembly | null;
  readonly scene: SceneConfig;
  readonly preview: { width: number; height: number; data: Uint8ClampedArray } | null;
}

/** Loft layers per piece. Enough to make the taper and lean read as smooth. */
const LOFT_LAYERS = 10;

/**
 * A piece as a lofted solid.
 *
 * The cross-section changes with height — scaled by the taper, shifted by the
 * lean — so this cannot be a straight extrusion. Layers come from
 * `crossSectionAt`, the same function the shadow simulator samples, so what is
 * drawn and what is simulated cannot drift apart.
 */
function pieceMesh(piece: Piece): TriangleMesh {
  const builder = new MeshBuilder();
  const layers: { ring: readonly { x: number; y: number }[]; z: number }[] = [];
  for (let i = 0; i <= LOFT_LAYERS; i++) {
    const z = (piece.top * i) / LOFT_LAYERS;
    layers.push({ ring: crossSectionAt(piece, z), z });
  }
  for (let l = 0; l + 1 < layers.length; l++) {
    const lower = layers[l];
    const upper = layers[l + 1];
    if (!lower || !upper) continue;
    const n = lower.ring.length;
    for (let i = 0; i < n; i++) {
      const a = lower.ring[i];
      const b = lower.ring[(i + 1) % n];
      const c = upper.ring[(i + 1) % n];
      const d = upper.ring[i];
      if (!a || !b || !c || !d) continue;
      builder.addQuad(
        { x: a.x, y: a.y, z: lower.z },
        { x: b.x, y: b.y, z: lower.z },
        { x: c.x, y: c.y, z: upper.z },
        { x: d.x, y: d.y, z: upper.z },
      );
    }
  }
  const bottom = layers[0];
  const top = layers[layers.length - 1];
  if (bottom && top) {
    for (const [ia, ib, ic] of triangulate(bottom.ring)) {
      const a = bottom.ring[ia];
      const b = bottom.ring[ib];
      const c = bottom.ring[ic];
      if (a && b && c) {
        builder.addTriangle(
          { x: a.x, y: a.y, z: bottom.z },
          { x: c.x, y: c.y, z: bottom.z },
          { x: b.x, y: b.y, z: bottom.z },
        );
      }
    }
    for (const [ia, ib, ic] of triangulate(top.ring)) {
      const a = top.ring[ia];
      const b = top.ring[ib];
      const c = top.ring[ic];
      if (a && b && c) {
        builder.addTriangle(
          { x: a.x, y: a.y, z: top.z },
          { x: b.x, y: b.y, z: top.z },
          { x: c.x, y: c.y, z: top.z },
        );
      }
    }
  }
  return builder.build();
}

export function Viewer3D({ assembly, scene, preview }: Viewer3DProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<ViewerState | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const state = createViewer(container);
    stateRef.current = state;
    return (): void => {
      state.dispose();
      stateRef.current = null;
    };
  }, []);

  useEffect(() => {
    stateRef.current?.setScene(scene);
  }, [scene]);

  useEffect(() => {
    stateRef.current?.setAssembly(assembly);
  }, [assembly]);

  useEffect(() => {
    stateRef.current?.setWallImage(preview);
  }, [preview]);

  return <div ref={containerRef} className="viewer3d" />;
}

interface ViewerState {
  readonly setScene: (scene: SceneConfig) => void;
  readonly setAssembly: (assembly: Assembly | null) => void;
  readonly setWallImage: (
    image: { width: number; height: number; data: Uint8ClampedArray } | null,
  ) => void;
  readonly dispose: () => void;
}

function createViewer(container: HTMLDivElement): ViewerState {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x141414);
  // Real-time shadows so the bulb, sitting among the pieces, throws them onto
  // each other. That inter-piece shading is most of what makes the render read
  // as a physical object. The wall is deliberately excluded below — it carries
  // the accurate soft-shadow render instead, which a shadow map cannot match.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 1, 6000);
  camera.position.set(260, 200, 420);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  // Kept low: the bulb should dominate, the way it does in the real thing.
  world.add(new THREE.AmbientLight(0xffffff, 0.22));
  const key = new THREE.DirectionalLight(0xffffff, 0.35);
  key.position.set(150, 260, 400);
  world.add(key);

  // One canvas for the life of the viewer, redrawn in place. Swapping
  // `texture.image` for a fresh canvas does not reliably re-upload, and the
  // board silently keeps showing the blank it was built with.
  const wallCanvas = blankCanvas();
  const wallTexture = new THREE.CanvasTexture(wallCanvas);
  wallTexture.colorSpace = THREE.SRGBColorSpace;
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(100, 100),
    new THREE.MeshBasicMaterial({ map: wallTexture, side: THREE.DoubleSide }),
  );
  world.add(wall);

  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 24),
    new THREE.MeshBasicMaterial({ color: 0xfff0c0 }),
  );
  world.add(bulb);
  const bulbGlow = new THREE.PointLight(0xffe8b0, 1, 0, 2);
  bulbGlow.castShadow = true;
  bulbGlow.shadow.mapSize.set(1024, 1024);
  bulbGlow.shadow.bias = -0.002;
  bulbGlow.shadow.camera.near = 1;
  world.add(bulbGlow);

  const tileMaterial = new THREE.MeshStandardMaterial({
    color: 0xc79a63,
    roughness: 0.62,
    metalness: 0.04,
  });
  const decorativeMaterial = new THREE.MeshStandardMaterial({
    color: 0x7fa6cc,
    roughness: 0.62,
    metalness: 0.04,
  });
  let solidMesh: THREE.Mesh | null = null;
  let decorativeMesh: THREE.Mesh | null = null;
  let framed = false;

  const clear = (mesh: THREE.Mesh | null): null => {
    if (mesh) {
      mesh.geometry.dispose();
      world.remove(mesh);
    }
    return null;
  };

  function setScene(config: SceneConfig): void {
    wall.geometry.dispose();
    wall.geometry = new THREE.PlaneGeometry(config.wall.width, config.wall.height);
    bulb.geometry.dispose();
    bulb.geometry = new THREE.SphereGeometry(config.bulb.radius, 32, 24);
    bulb.position.set(config.bulb.center.x, config.bulb.center.y, config.bulb.center.z);
    bulbGlow.position.copy(bulb.position);
    const reach = Math.max(config.wall.width, config.wall.height) * 1.5;
    bulbGlow.distance = reach;
    // Point-light falloff is inverse-square, so intensity has to scale with the
    // square of the scene size or a 900 mm wall renders almost black.
    bulbGlow.intensity = reach * reach * 0.06;
    bulbGlow.shadow.camera.far = reach;
    controls.target.set(0, 0, config.bulb.center.z / 2);
  }

  function setAssembly(assembly: Assembly | null): void {
    solidMesh = clear(solidMesh);
    decorativeMesh = clear(decorativeMesh);
    if (!assembly || assembly.pieces.length === 0) return;

    const structural = assembly.pieces.filter((p) => !p.decorative).map(pieceMesh);
    const decorative = assembly.pieces.filter((p) => p.decorative).map(pieceMesh);

    if (structural.length > 0) {
      solidMesh = new THREE.Mesh(toGeometry(mergeMeshes(structural)), tileMaterial);
      solidMesh.castShadow = true;
      solidMesh.receiveShadow = true;
      world.add(solidMesh);
    }
    if (decorative.length > 0) {
      decorativeMesh = new THREE.Mesh(toGeometry(mergeMeshes(decorative)), decorativeMaterial);
      decorativeMesh.castShadow = true;
      decorativeMesh.receiveShadow = true;
      world.add(decorativeMesh);
    }

    // Frame the board, not the cluster: the shadow is the point, and it spreads
    // far wider than the pieces that cast it.
    if (!framed) {
      const span = Math.max(
        assembly.scene.wall.width,
        assembly.scene.wall.height,
        clusterExtent(assembly.pieces).radius * 2,
      );
      // Back off far enough that `span` actually fits the vertical field of
      // view, with margin — eyeballing a multiple of the span crops the board.
      const distance = (span / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.25;
      camera.position.set(distance * 0.35, distance * 0.25, distance);
      framed = true;
    }
  }

  function setWallImage(
    image: { width: number; height: number; data: Uint8ClampedArray } | null,
  ): void {
    const ctx = wallCanvas.getContext('2d');
    if (!ctx) return;
    if (!image) {
      ctx.fillStyle = '#f2ece2';
      ctx.fillRect(0, 0, wallCanvas.width, wallCanvas.height);
      wallTexture.needsUpdate = true;
      return;
    }
    if (wallCanvas.width !== image.width || wallCanvas.height !== image.height) {
      wallCanvas.width = image.width;
      wallCanvas.height = image.height;
    }
    const bitmap = ctx.createImageData(image.width, image.height);
    bitmap.data.set(image.data);
    ctx.putImageData(bitmap, 0, 0);
    wallTexture.needsUpdate = true;
  }

  function resize(): void {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  let frame = 0;
  const tick = (): void => {
    controls.update();
    renderer.render(world, camera);
    frame = requestAnimationFrame(tick);
  };
  tick();

  return {
    setScene,
    setAssembly,
    setWallImage,
    dispose: (): void => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      clear(solidMesh);
      clear(decorativeMesh);
      wall.geometry.dispose();
      wall.material.dispose();
      wallTexture.dispose();
      bulb.geometry.dispose();
      bulb.material.dispose();
      tileMaterial.dispose();
      decorativeMaterial.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    },
  };
}

function toGeometry(mesh: { positions: Float32Array; normals: Float32Array }): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  return geometry;
}

function blankCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f2ece2';
    ctx.fillRect(0, 0, 8, 8);
  }
  return canvas;
}
