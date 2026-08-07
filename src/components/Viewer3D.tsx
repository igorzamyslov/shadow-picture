import { type JSX, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { type TriangleMesh } from '../lib/mesh';
import { type SceneConfig, type Vec3 } from '../lib/geometry';
import { type BinaryMask } from '../lib/image';
import { type OverlayToggles } from './SceneControls';

export interface Viewer3DProps {
  readonly mesh: TriangleMesh | null;
  readonly scene: SceneConfig;
  readonly overlays: OverlayToggles;
  readonly target: BinaryMask | null;
  readonly simulated: BinaryMask | null;
  readonly boundary: BinaryMask | null;
}

const OVERLAY_RES = 256;

export function Viewer3D({
  mesh,
  scene,
  overlays,
  target,
  simulated,
  boundary,
}: Viewer3DProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<ViewerState | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const state = createViewerState(container);
    stateRef.current = state;
    return (): void => {
      state.dispose();
      stateRef.current = null;
    };
  }, []);

  useEffect(() => {
    const state = stateRef.current;
    if (!state) return;
    state.updateScene(scene);
    state.updateMesh(mesh);
    state.updateOverlay(buildOverlayCanvas(overlays, target, simulated, boundary));
  }, [scene, mesh, overlays, target, simulated, boundary]);

  return <div ref={containerRef} className="viewer3d" />;
}

interface ViewerState {
  readonly updateMesh: (mesh: TriangleMesh | null) => void;
  readonly updateScene: (scene: SceneConfig) => void;
  readonly updateOverlay: (canvas: HTMLCanvasElement | null) => void;
  readonly dispose: () => void;
}

function createViewerState(container: HTMLDivElement): ViewerState {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(0x111111);
  container.appendChild(renderer.domElement);

  const scene3 = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000);
  camera.position.set(180, 130, 320);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 0, 30);

  scene3.add(new THREE.AmbientLight(0xffffff, 0.5));
  const directional = new THREE.DirectionalLight(0xffffff, 1.1);
  directional.position.set(100, 200, 300);
  scene3.add(directional);

  const wallTexture = new THREE.CanvasTexture(blankWallCanvas());
  wallTexture.colorSpace = THREE.SRGBColorSpace;
  // Image-space convention: top-down rows. Three.js textures are bottom-up by default;
  // flip Y so v=0 in our canvas maps to the *top* of the wall plane.
  wallTexture.flipY = true;
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(100, 100),
    new THREE.MeshStandardMaterial({
      map: wallTexture,
      side: THREE.DoubleSide,
      roughness: 1,
    }),
  );
  scene3.add(wall);

  const lightMarker = new THREE.Mesh(
    new THREE.SphereGeometry(3, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xffe080 }),
  );
  scene3.add(lightMarker);

  const lightRays = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffc040, opacity: 0.3, transparent: true }),
  );
  scene3.add(lightRays);

  let voxelMesh: THREE.Mesh | null = null;
  const voxelMaterial = new THREE.MeshStandardMaterial({
    color: 0xb88a4a,
    roughness: 0.7,
    metalness: 0.05,
  });

  function applyScene(sceneConfig: SceneConfig): void {
    wall.geometry.dispose();
    wall.geometry = new THREE.PlaneGeometry(sceneConfig.wall.width, sceneConfig.wall.height);
    lightMarker.position.set(sceneConfig.light.x, sceneConfig.light.y, sceneConfig.light.z);
    updateLightRays(lightRays, sceneConfig.light, sceneConfig.wall);
    controls.target.set(0, 0, (sceneConfig.objectZMin + sceneConfig.objectZMax) / 2);
  }

  function applyMesh(triMesh: TriangleMesh | null): void {
    if (voxelMesh) {
      voxelMesh.geometry.dispose();
      scene3.remove(voxelMesh);
      voxelMesh = null;
    }
    if (!triMesh || triMesh.positions.length === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(triMesh.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(triMesh.normals, 3));
    voxelMesh = new THREE.Mesh(geometry, voxelMaterial);
    scene3.add(voxelMesh);
  }

  function applyOverlay(canvas: HTMLCanvasElement | null): void {
    const next = canvas ?? blankWallCanvas();
    wallTexture.image = next;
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

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  let frame = 0;
  function tick(): void {
    controls.update();
    renderer.render(scene3, camera);
    frame = requestAnimationFrame(tick);
  }
  tick();

  return {
    updateScene: applyScene,
    updateMesh: applyMesh,
    updateOverlay: applyOverlay,
    dispose: (): void => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
      wall.geometry.dispose();
      wall.material.dispose();
      wallTexture.dispose();
      lightMarker.geometry.dispose();
      lightMarker.material.dispose();
      lightRays.geometry.dispose();
      lightRays.material.dispose();
      voxelMaterial.dispose();
      if (voxelMesh) {
        voxelMesh.geometry.dispose();
      }
      container.removeChild(renderer.domElement);
    },
  };
}

function updateLightRays(
  rays: THREE.LineSegments,
  light: Vec3,
  wall: { width: number; height: number },
): void {
  const hw = wall.width / 2;
  const hh = wall.height / 2;
  const corners: readonly [number, number, number][] = [
    [-hw, -hh, 0],
    [hw, -hh, 0],
    [hw, hh, 0],
    [-hw, hh, 0],
  ];
  const points: number[] = [];
  for (const corner of corners) {
    points.push(light.x, light.y, light.z, corner[0], corner[1], corner[2]);
  }
  rays.geometry.dispose();
  rays.geometry = new THREE.BufferGeometry();
  rays.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
}

function blankWallCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = OVERLAY_RES;
  canvas.height = OVERLAY_RES;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#e2e2e2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Build a wall-texture canvas combining the enabled mask overlays. Each layer
 * gets a distinct hue (target = dark gray shadow, simulated = blue, boundary
 * = yellow) with alpha so the user can see how they overlap.
 */
function buildOverlayCanvas(
  toggles: OverlayToggles,
  target: BinaryMask | null,
  simulated: BinaryMask | null,
  boundary: BinaryMask | null,
): HTMLCanvasElement {
  const canvas = blankWallCanvas();
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  if (toggles.boundary && boundary) {
    drawMask(ctx, boundary, canvas.width, canvas.height, [255, 205, 64], 0.35);
  }
  if (toggles.target && target) {
    drawMask(ctx, target, canvas.width, canvas.height, [40, 40, 40], 0.65);
  }
  if (toggles.simulated && simulated) {
    drawMask(ctx, simulated, canvas.width, canvas.height, [48, 112, 240], 0.55);
  }
  return canvas;
}

function drawMask(
  ctx: CanvasRenderingContext2D,
  mask: BinaryMask,
  width: number,
  height: number,
  rgb: readonly [number, number, number],
  alpha: number,
): void {
  // Nearest-neighbour upscale the binary mask onto an offscreen ImageData of the
  // overlay canvas's resolution.
  const image = ctx.createImageData(width, height);
  for (let py = 0; py < height; py++) {
    const mj = Math.min(Math.floor((py / height) * mask.height), mask.height - 1);
    for (let px = 0; px < width; px++) {
      const mi = Math.min(Math.floor((px / width) * mask.width), mask.width - 1);
      if (mask.data[mj * mask.width + mi] !== 1) continue;
      const idx = (py * width + px) * 4;
      image.data[idx] = rgb[0];
      image.data[idx + 1] = rgb[1];
      image.data[idx + 2] = rgb[2];
      image.data[idx + 3] = Math.round(alpha * 255);
    }
  }
  // We need to alpha-blend this onto whatever is already on the canvas.
  // Easiest: paint via a temporary canvas + drawImage(globalCompositeOperation default).
  const temp = document.createElement('canvas');
  temp.width = width;
  temp.height = height;
  const tctx = temp.getContext('2d');
  if (!tctx) return;
  tctx.putImageData(image, 0, 0);
  ctx.drawImage(temp, 0, 0);
}
