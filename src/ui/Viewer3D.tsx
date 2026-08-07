/**
 * The piece in 3D: tiles on their pegs, the bulb at its true size, and the
 * backboard carrying the rendered soft shadow.
 *
 * Showing the bulb at its real diameter is not decoration — its size is what
 * sets the whole design, and seeing a 60 mm globe fill the space between the
 * tiles explains the blur figures better than any readout.
 */

import { type JSX, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { cylinder, extrudeRing, mergeMeshes } from '../core/mesh';
import { clusterExtent } from '../core/solve';
import { type Assembly, type SceneConfig } from '../core/types';

export interface Viewer3DProps {
  readonly assembly: Assembly | null;
  readonly scene: SceneConfig;
  readonly preview: { width: number; height: number; data: Uint8ClampedArray } | null;
  readonly showPegs: boolean;
}

const TILE_CHAMFER_MM = 0.6;

export function Viewer3D({ assembly, scene, preview, showPegs }: Viewer3DProps): JSX.Element {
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
    stateRef.current?.setAssembly(assembly, showPegs);
  }, [assembly, showPegs]);

  useEffect(() => {
    stateRef.current?.setWallImage(preview);
  }, [preview]);

  return <div ref={containerRef} className="viewer3d" />;
}

interface ViewerState {
  readonly setScene: (scene: SceneConfig) => void;
  readonly setAssembly: (assembly: Assembly | null, showPegs: boolean) => void;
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

  const wallTexture = new THREE.CanvasTexture(blankCanvas());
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
  const pegMaterial = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.8 });

  let tileMesh: THREE.Mesh | null = null;
  let decorativeMesh: THREE.Mesh | null = null;
  let pegMesh: THREE.Mesh | null = null;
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

  function setAssembly(assembly: Assembly | null, showPegs: boolean): void {
    tileMesh = clear(tileMesh);
    decorativeMesh = clear(decorativeMesh);
    pegMesh = clear(pegMesh);
    if (!assembly || assembly.tiles.length === 0) return;

    const structural = assembly.tiles
      .filter((t) => !t.decorative)
      .map((t) => extrudeRing(t.outline, t.z - t.thickness / 2, t.z + t.thickness / 2, { chamferMm: TILE_CHAMFER_MM }));
    const decorative = assembly.tiles
      .filter((t) => t.decorative)
      .map((t) => extrudeRing(t.outline, t.z - t.thickness / 2, t.z + t.thickness / 2, { chamferMm: TILE_CHAMFER_MM }));

    if (structural.length > 0) {
      tileMesh = new THREE.Mesh(toGeometry(mergeMeshes(structural)), tileMaterial);
      tileMesh.castShadow = true;
      tileMesh.receiveShadow = true;
      world.add(tileMesh);
    }
    if (decorative.length > 0) {
      decorativeMesh = new THREE.Mesh(toGeometry(mergeMeshes(decorative)), decorativeMaterial);
      decorativeMesh.castShadow = true;
      decorativeMesh.receiveShadow = true;
      world.add(decorativeMesh);
    }
    if (showPegs && assembly.standoffs.length > 0) {
      const pegs = assembly.standoffs.map((peg) =>
        cylinder(peg.wallPoint, 0, Math.max(0.1, peg.length), peg.diameter / 2, 12),
      );
      pegMesh = new THREE.Mesh(toGeometry(mergeMeshes(pegs)), pegMaterial);
      pegMesh.castShadow = true;
      pegMesh.receiveShadow = true;
      world.add(pegMesh);
    }

    // Frame the piece the first time something appears, then leave the camera
    // alone so re-solving does not yank the user's view around.
    if (!framed) {
      const extent = clusterExtent(assembly.tiles);
      const distance = Math.max(extent.radius * 4, 260);
      camera.position.set(distance * 0.55, distance * 0.42, distance);
      framed = true;
    }
  }

  function setWallImage(
    image: { width: number; height: number; data: Uint8ClampedArray } | null,
  ): void {
    if (!image) {
      wallTexture.image = blankCanvas();
      wallTexture.needsUpdate = true;
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const bitmap = ctx.createImageData(image.width, image.height);
    bitmap.data.set(image.data);
    ctx.putImageData(bitmap, 0, 0);
    wallTexture.image = canvas;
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
      clear(tileMesh);
      clear(decorativeMesh);
      clear(pegMesh);
      wall.geometry.dispose();
      wall.material.dispose();
      wallTexture.dispose();
      bulb.geometry.dispose();
      bulb.material.dispose();
      tileMaterial.dispose();
      decorativeMaterial.dispose();
      pegMaterial.dispose();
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
