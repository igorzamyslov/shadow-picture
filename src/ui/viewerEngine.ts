/**
 * The 3D view, framed and lit like the reference photos.
 *
 * World coordinates are the core's: millimetres, board in z = 0, +y up, so
 * the board hangs like the framed pieces in the photos and the camera looks
 * at it face on, a few degrees off axis.
 *
 * Two states, mirroring the photo pairs:
 * - lamp off (odd photos): soft neutral room light from top-front, a pale
 *   board, matte wood/gold pieces throwing small contact shadows from a
 *   directional shadow map, the bulb a mirrored dome.
 * - lamp on (even photos): dark room; the board shows the worker's simulated
 *   soft shadow as an unlit texture; a point light at the emitter lights the
 *   piece faces and lets pieces shade each other. The board must not take
 *   three.js shadows as well, or the shadow would be drawn twice — once soft
 *   and correct, once hard and from a point.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { type RasterImage } from '../core/raster';
import { type Assembly, type Scene, type Vec2 } from '../core/types';
import { previewPositions } from './previewMesh';

const FOV_DEG = 30;
/** The photos are taken a little off axis; dead-on hides the relief. */
const AZIMUTH_DEG = 10;
const ELEVATION_DEG = 4;
/** Room round the frame so the view reads as an object on a wall. */
const FRAME_MARGIN = 1.12;
const FRAME_THICKNESS_MM = 14;
const FRAME_DEPTH_FRACTION = 0.16;
/** A picture larger than this is on a wall or a ceiling, not in a framed box. */
const FRAMED_UP_TO_MM = 1200;
/** What the lights and the shadow biases were set by eye on. */
const REFERENCE_MM = 400;
const REFERENCE_CLUSTER = 0.55;
const LAMP_INTENSITY = 1400;
const LAMP_DECAY = 1.5;

/** How many times the reference board this one is, never less than one. */
const timesReference = ({
  width,
  height,
}: {
  readonly width: number;
  readonly height: number;
}): number => Math.max(1, Math.max(width, height) / REFERENCE_MM);

function frameOf({ width, height }: { readonly width: number; readonly height: number }): {
  readonly thickness: number;
  readonly depth: number;
} {
  const long = Math.max(width, height);
  return long > FRAMED_UP_TO_MM
    ? { thickness: 0, depth: 0 }
    : { thickness: FRAME_THICKNESS_MM, depth: FRAME_DEPTH_FRACTION * long };
}

/** White light and an untinted texture: not a colour of the page, so not a token. */
const WHITE = new THREE.Color(1, 1, 1);

/**
 * The scene's colours, as CSS colours from the tokens (`--page` and `--scene-*` in tokens.css). The
 * React shell reads them at start and on every change of scheme; the engine holds no colour of its own.
 */
export interface SceneColors {
  /** The room with the lamp off: the page's own colour, so the board sits on the page. */
  readonly room: string;
  readonly roomLit: string;
  readonly board: string;
  readonly boardLit: string;
  readonly frame: string;
  readonly frameLit: string;
  readonly block: string;
  readonly socket: string;
  readonly warm: string;
  readonly bounce: string;
  readonly skyGround: string;
  readonly outlinePicture: string;
  readonly outlineSilhouette: string;
}

/** The token each colour is read from. */
export const SCENE_TOKENS: Record<keyof SceneColors, string> = {
  room: '--page',
  roomLit: '--scene-room-lit',
  board: '--scene-board',
  boardLit: '--scene-board-lit',
  frame: '--scene-frame',
  frameLit: '--scene-frame-lit',
  block: '--scene-block',
  socket: '--scene-socket',
  warm: '--scene-warm',
  bounce: '--scene-bounce',
  skyGround: '--scene-sky-ground',
  outlinePicture: '--outline-picture',
  outlineSilhouette: '--outline-silhouette',
};

export interface ViewerOutlines {
  readonly target: Float32Array | null;
  readonly silhouette: Float32Array | null;
  readonly showTarget: boolean;
  readonly showSilhouette: boolean;
}

export interface ViewerEngine {
  readonly setScene: (scene: Scene) => void;
  readonly setAssembly: (assembly: Assembly | null) => void;
  readonly setLitBoard: (image: RasterImage | null) => void;
  readonly setLampOn: (on: boolean) => void;
  readonly setOutlines: (outlines: ViewerOutlines) => void;
  readonly setBoardClick: (handler: ((p: Vec2) => void) | null) => void;
  /** The scene's colours, from the tokens; again on a change of scheme. */
  readonly setColors: (colors: SceneColors) => void;
  /** Back to the camera the view opened with. */
  readonly resetView: () => void;
  /** Smooth orbiting (damping) unless the person asked for less motion. */
  readonly setReducedMotion: (reduce: boolean) => void;
  readonly dispose: () => void;
}

/** Soft radial falloff for the bulb's glow sprite. */
function glowTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
      const a = Math.max(0, 1 - r) ** 1.6;
      const k = (y * n + x) * 4;
      data[k] = 255;
      data[k + 1] = 255;
      data[k + 2] = 255;
      data[k + 3] = Math.round(255 * a);
    }
  }
  const tex = new THREE.DataTexture(data, n, n);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The lit board as a texture. DataTexture rather than a canvas: two canvas
 * attempts in an earlier version silently failed to re-upload. Image rows run
 * top-down, texture rows bottom-up, and DataTexture ignores `flipY` — so flip
 * on the CPU.
 */
function boardTexture(image: RasterImage): THREE.DataTexture {
  const { width, height } = image;
  const flipped = new Uint8Array(width * height * 4);
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    const from = (height - 1 - y) * row;
    flipped.set(image.data.subarray(from, from + row), y * row);
  }
  const tex = new THREE.DataTexture(flipped, width, height);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export function createViewer(container: HTMLElement): ViewerEngine {
  // Colours until the first `setColors`, which the shell calls at once.
  let colors: { [K in keyof SceneColors]: THREE.Color } = {
    room: new THREE.Color(),
    roomLit: new THREE.Color(),
    board: new THREE.Color(),
    boardLit: new THREE.Color(),
    frame: new THREE.Color(),
    frameLit: new THREE.Color(),
    block: new THREE.Color(),
    socket: new THREE.Color(),
    warm: new THREE.Color(),
    bounce: new THREE.Color(),
    skyGround: new THREE.Color(),
    outlinePicture: new THREE.Color(),
    outlineSilhouette: new THREE.Color(),
  };

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  // Plain PCF honours `shadow.radius`, which keeps contact shadows soft.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);

  const world = new THREE.Scene();
  world.background = colors.room.clone();
  const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 1, 10000);
  const controls = new OrbitControls(camera, renderer.domElement);
  // OrbitControls takes every touch (`touch-action: none`), and the frame fills a phone's screen, so
  // the page could not be scrolled past it. A finger moving up or down scrolls; sideways turns.
  renderer.domElement.style.touchAction = 'pan-y';
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  // On a wall the blocks are a small group beside the middle: zooming goes to what is pointed at.
  controls.zoomToCursor = true;
  /** The person turned or zoomed: a resize keeps their camera instead of fitting the board again. */
  let moved = false;
  const onStart = (): void => {
    moved = true;
  };
  controls.addEventListener('start', onStart);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  // --- lights ------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(WHITE, colors.skyGround, 1.6);
  const sun = new THREE.DirectionalLight(WHITE, 1.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 3;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.4;
  world.add(hemi, sun, sun.target);

  // Room bounce: rim tops lie on lines through the emitter, so the lamp only
  // grazes them; without this they would render black, which the photos' do not.
  const ambientOn = new THREE.AmbientLight(colors.bounce, 0.7);
  const lamp = new THREE.PointLight(colors.warm, LAMP_INTENSITY, 0, LAMP_DECAY);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.radius = 2;
  lamp.shadow.bias = -0.002;
  world.add(ambientOn, lamp);

  // --- board and frame ---------------------------------------------------
  let litTexture: THREE.DataTexture | null = null;
  const boardOff = new THREE.MeshStandardMaterial({ color: colors.board, roughness: 0.95 });
  const boardOn = new THREE.MeshBasicMaterial({ color: colors.boardLit, toneMapped: false });
  const board = new THREE.Mesh<THREE.PlaneGeometry, THREE.Material>(
    new THREE.PlaneGeometry(1, 1),
    boardOff,
  );
  world.add(board);

  const frameMaterial = new THREE.MeshStandardMaterial({ color: colors.frame, roughness: 0.9 });
  const frame = new THREE.Group();
  world.add(frame);

  // --- bulb --------------------------------------------------------------
  const chrome = new THREE.MeshStandardMaterial({
    color: WHITE,
    metalness: 1,
    roughness: 0.08,
    envMap,
  });
  const socketMaterial = new THREE.MeshStandardMaterial({
    color: colors.socket,
    metalness: 0.6,
    roughness: 0.4,
  });
  const glass = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), chrome);
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32), socketMaterial);
  const glowMap = glowTexture();
  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowMap,
      color: colors.warm,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  // A tight bright core over the wide halo: the glass is a dark crown mirror
  // facing the viewer, so in the photos the glow reads as a ring round it.
  const glowCore = new THREE.Sprite(glow.material);
  world.add(glass, socket, glow, glowCore);

  // --- pieces ------------------------------------------------------------
  const pieceMaterial = new THREE.MeshStandardMaterial({
    color: colors.block,
    roughness: 0.72,
    metalness: 0.08,
  });
  const pieces = new THREE.Mesh(new THREE.BufferGeometry(), pieceMaterial);
  pieces.castShadow = true;
  pieces.receiveShadow = true;
  world.add(pieces);

  // --- outlines ----------------------------------------------------------
  const targetLine = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: colors.outlinePicture, toneMapped: false }),
  );
  const silhouetteLine = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: colors.outlineSilhouette, toneMapped: false }),
  );
  world.add(targetLine, silhouetteLine);

  let lampOn = false;
  let framedKey = '';
  let boardSize = { width: 400, height: 400 };

  // --- drawing on demand: a frame when something changed, and while the orbit glides to rest ---
  let raf = 0;
  function render(): void {
    raf = 0;
    // While damping glides, update() reports a change and the 'change' listener asks for the next frame.
    controls.update();
    renderer.render(world, camera);
  }
  function requestRender(): void {
    if (raf === 0) raf = requestAnimationFrame(render);
  }
  controls.addEventListener('change', requestRender);

  function applyLampState(): void {
    world.background = (lampOn ? colors.roomLit : colors.room).clone();
    hemi.visible = !lampOn;
    sun.visible = !lampOn;
    ambientOn.visible = lampOn;
    lamp.visible = lampOn;
    glow.visible = lampOn;
    glowCore.visible = lampOn;
    board.material = lampOn ? boardOn : boardOff;
    // The lit board already carries the simulated shadow.
    board.receiveShadow = !lampOn;
    chrome.envMapIntensity = lampOn ? 0.15 : 1;
    frameMaterial.color.copy(lampOn ? colors.frameLit : colors.frame);
    requestRender();
  }

  function applyColors(): void {
    hemi.groundColor.copy(colors.skyGround);
    ambientOn.color.copy(colors.bounce);
    lamp.color.copy(colors.warm);
    boardOff.color.copy(colors.board);
    boardOn.color.copy(litTexture ? WHITE : colors.boardLit);
    socketMaterial.color.copy(colors.socket);
    glow.material.color.copy(colors.warm);
    pieceMaterial.color.copy(colors.block);
    targetLine.material.color.copy(colors.outlinePicture);
    silhouetteLine.material.color.copy(colors.outlineSilhouette);
    applyLampState();
  }

  function frameBoard(width: number, height: number): void {
    const { depth, thickness: t } = frameOf(boardSize);
    for (const child of frame.children) {
      const g: unknown = child instanceof THREE.Mesh ? child.geometry : null;
      if (g instanceof THREE.BufferGeometry) g.dispose();
    }
    frame.clear();
    const wall = (w: number, h: number, x: number, y: number): void => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), frameMaterial);
      m.position.set(x, y, depth / 2);
      m.castShadow = true;
      m.receiveShadow = true;
      frame.add(m);
    };
    if (t > 0) {
      wall(width + 2 * t, t, 0, height / 2 + t / 2);
      wall(width + 2 * t, t, 0, -height / 2 - t / 2);
      wall(t, height, -width / 2 - t / 2, 0);
      wall(t, height, width / 2 + t / 2, 0);
    }

    placeCamera();

    const span = Math.max(width, height) / 2 + t;
    const cam = sun.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 1;
    cam.far = span * 8;
    cam.updateProjectionMatrix();
    // Top-front, a little left: the soft key light of a room ceiling.
    sun.position.set(-0.25 * span, 1.1 * span, 2.2 * span);
    sun.target.position.set(0, 0, 0);
    // A texel of the shadow map covers more of a larger board, and the bias is measured in them.
    sun.shadow.normalBias = 0.4 * timesReference(boardSize);
    lamp.shadow.camera.far = Math.hypot(width, height) * 1.2;
  }

  /** The opening camera: the framed board, a few degrees off axis, filling the view's aspect. */
  function placeCamera(): void {
    const { width, height } = boardSize;
    const { depth, thickness: t } = frameOf(boardSize);
    const outerW = width + 2 * t;
    const outerH = height + 2 * t;
    const half = (FOV_DEG * Math.PI) / 360;
    const fit = Math.max(
      outerH / 2 / Math.tan(half),
      outerW / 2 / (Math.tan(half) * camera.aspect),
    );
    const distance = fit * FRAME_MARGIN + depth;
    const az = (AZIMUTH_DEG * Math.PI) / 180;
    const el = (ELEVATION_DEG * Math.PI) / 180;
    camera.position.set(
      distance * Math.sin(az) * Math.cos(el),
      distance * Math.sin(el),
      distance * Math.cos(az) * Math.cos(el),
    );
    // On a ceiling the blocks are a tenth of the picture: close enough to see them, but never
    // through them, and never so far out that the picture is lost.
    camera.near = distance / 200;
    camera.far = distance * 10;
    controls.minDistance = distance / 25;
    controls.maxDistance = distance * 4;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    controls.update();
    requestRender();
  }

  function setScene(scene: Scene): void {
    const { width, height } = scene.board;
    boardSize = { width, height };
    board.geometry.dispose();
    board.geometry = new THREE.PlaneGeometry(width, height);
    // Re-frame only when the board changes, so a solve never yanks the
    // camera out from under someone orbiting.
    const key = `${width.toFixed(1)}x${height.toFixed(1)}`;
    if (key !== framedKey) {
      framedKey = key;
      moved = false;
      frameBoard(width, height);
    }
    const { lamp: l } = scene;
    const r = l.glassDiameterMm / 2;
    glass.scale.setScalar(r);
    glass.position.set(l.x, l.y, l.heightMm);
    // Socket from the board up into the glass's lower third.
    const neckTop = Math.max(2, l.heightMm - 0.6 * r);
    socket.scale.set(0.42 * r, neckTop, 0.42 * r);
    socket.rotation.set(Math.PI / 2, 0, 0);
    socket.position.set(l.x, l.y, neckTop / 2);
    lamp.position.set(l.x, l.y, l.heightMm);
    glow.position.set(l.x, l.y, l.heightMm);
    // Nothing blocks the light nearer than the glass, and a near plane there keeps the depth fine.
    lamp.shadow.camera.near = Math.max(1, 0.8 * r);
    lamp.shadow.camera.updateProjectionMatrix();
    // The halo grows with the picture, slower than it, or a lit bulb on a ceiling would be a speck.
    glow.scale.setScalar(l.glassDiameterMm * 4 * Math.sqrt(timesReference(scene.board)));
    glowCore.position.copy(glow.position);
    glowCore.scale.setScalar(l.glassDiameterMm * 1.7);
    requestRender();
  }

  function setAssembly(assembly: Assembly | null): void {
    const geometry = new THREE.BufferGeometry();
    if (assembly && assembly.pieces.length > 0) {
      // The blocks of a larger cluster stand farther from the lamp: as much light on them as on the reference's.
      const spread =
        (timesReference(assembly.scene.board) * assembly.clusterSize) / REFERENCE_CLUSTER;
      lamp.intensity = LAMP_INTENSITY * Math.max(1, spread) ** LAMP_DECAY;
      const positions = previewPositions(assembly.scene, assembly.profile, assembly.pieces);
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
    }
    pieces.geometry.dispose();
    pieces.geometry = geometry;
    requestRender();
  }

  function setLitBoard(image: RasterImage | null): void {
    litTexture?.dispose();
    litTexture = image ? boardTexture(image) : null;
    boardOn.map = litTexture;
    boardOn.color.copy(litTexture ? WHITE : colors.boardLit);
    boardOn.needsUpdate = true;
    requestRender();
  }

  function setLine(line: THREE.LineSegments, segments: Float32Array | null, show: boolean): void {
    line.geometry.dispose();
    const g = new THREE.BufferGeometry();
    if (segments && segments.length >= 4) {
      const n = segments.length / 2;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        pos[i * 3] = segments[i * 2] ?? 0;
        pos[i * 3 + 1] = segments[i * 2 + 1] ?? 0;
        // Just above the board, below every piece top; higher on a large one, seen from farther off.
        pos[i * 3 + 2] = 0.3 * timesReference(boardSize);
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    }
    line.geometry = g;
    line.visible = show;
  }

  function setOutlines(o: ViewerOutlines): void {
    setLine(targetLine, o.target, o.showTarget);
    setLine(silhouetteLine, o.silhouette, o.showSilhouette);
    requestRender();
  }

  // --- click on the board (manual lamp placement) -------------------------
  let clickHandler: ((p: Vec2) => void) | null = null;
  let downAt: { x: number; y: number } | null = null;
  const raycaster = new THREE.Raycaster();
  const onDown = (e: PointerEvent): void => {
    downAt = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent): void => {
    const start = downAt;
    downAt = null;
    // A drag is an orbit, not a click.
    if (!clickHandler || !start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(board, false)[0];
    if (!hit) return;
    const { width, height } = boardSize;
    if (Math.abs(hit.point.x) <= width / 2 && Math.abs(hit.point.y) <= height / 2) {
      clickHandler({ x: hit.point.x, y: hit.point.y });
    }
  };
  renderer.domElement.addEventListener('pointerdown', onDown);
  renderer.domElement.addEventListener('pointerup', onUp);

  // --- keyboard: the canvas is a tab stop ----------------------------------
  // Arrows turn the board about its centre, + and − zoom, 0 puts the camera back.
  const spherical = new THREE.Spherical();
  const offset = new THREE.Vector3();
  const STEP = (6 * Math.PI) / 180;
  const onKey = (e: KeyboardEvent): void => {
    let turn = 0;
    let tilt = 0;
    let zoom = 1;
    switch (e.key) {
      case 'ArrowLeft':
        turn = -STEP;
        break;
      case 'ArrowRight':
        turn = STEP;
        break;
      case 'ArrowUp':
        tilt = -STEP;
        break;
      case 'ArrowDown':
        tilt = STEP;
        break;
      case '+':
      case '=':
        zoom = 0.9;
        break;
      case '-':
      case '_':
        zoom = 1 / 0.9;
        break;
      case '0':
      case 'Home':
        e.preventDefault();
        moved = false;
        placeCamera();
        return;
      default:
        return;
    }
    e.preventDefault();
    moved = true;
    // The board stands in the xy-plane facing +z: orbit about the y axis and tilt towards it.
    offset.copy(camera.position).sub(controls.target);
    const y2z = new THREE.Quaternion().setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0));
    offset.applyQuaternion(y2z);
    spherical.setFromVector3(offset);
    spherical.theta += turn;
    spherical.phi = Math.min(Math.PI - 0.05, Math.max(0.05, spherical.phi + tilt));
    spherical.radius = Math.min(
      controls.maxDistance,
      Math.max(controls.minDistance, spherical.radius * zoom),
    );
    offset.setFromSpherical(spherical).applyQuaternion(y2z.invert());
    camera.position.copy(controls.target).add(offset);
    camera.lookAt(controls.target);
    controls.update();
  };
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute(
    'aria-label',
    'The picture and its blocks in 3D. Drag or use the arrow keys to turn it, scroll or press plus and minus to zoom, 0 to reset.',
  );
  renderer.domElement.addEventListener('keydown', onKey);

  function resize(): void {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    // `false`: CSS sizes the canvas. Letting three set its style width from
    // device pixels is what made the canvas grow without bound on HiDPI.
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // The board keeps filling a frame whose shape changed, unless the person has moved the camera.
    if (!moved) placeCamera();
    requestRender();
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  applyLampState();

  return {
    setScene,
    setAssembly,
    setLitBoard,
    setLampOn: (on: boolean): void => {
      lampOn = on;
      applyLampState();
    },
    setOutlines,
    setBoardClick: (handler): void => {
      clickHandler = handler;
      renderer.domElement.style.cursor = handler ? 'crosshair' : '';
    },
    setColors: (next: SceneColors): void => {
      const read = (css: string, was: THREE.Color): THREE.Color =>
        css === '' ? was : new THREE.Color(css);
      colors = {
        room: read(next.room, colors.room),
        roomLit: read(next.roomLit, colors.roomLit),
        board: read(next.board, colors.board),
        boardLit: read(next.boardLit, colors.boardLit),
        frame: read(next.frame, colors.frame),
        frameLit: read(next.frameLit, colors.frameLit),
        block: read(next.block, colors.block),
        socket: read(next.socket, colors.socket),
        warm: read(next.warm, colors.warm),
        bounce: read(next.bounce, colors.bounce),
        skyGround: read(next.skyGround, colors.skyGround),
        outlinePicture: read(next.outlinePicture, colors.outlinePicture),
        outlineSilhouette: read(next.outlineSilhouette, colors.outlineSilhouette),
      };
      applyColors();
    },
    resetView: (): void => {
      moved = false;
      placeCamera();
    },
    setReducedMotion: (reduce: boolean): void => {
      controls.enableDamping = !reduce;
    },
    dispose: (): void => {
      cancelAnimationFrame(raf);
      controls.removeEventListener('change', requestRender);
      controls.removeEventListener('start', onStart);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('keydown', onKey);
      controls.dispose();
      world.traverse((obj) => {
        // `instanceof Mesh` narrows to Mesh<any>; go through unknown.
        const g: unknown =
          obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments ? obj.geometry : null;
        if (g instanceof THREE.BufferGeometry) g.dispose();
      });
      for (const m of [
        boardOff,
        boardOn,
        frameMaterial,
        chrome,
        socketMaterial,
        pieceMaterial,
        glow.material,
        targetLine.material,
        silhouetteLine.material,
      ]) {
        m.dispose();
      }
      litTexture?.dispose();
      glowMap.dispose();
      envMap.dispose();
      pmrem.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    },
  };
}
