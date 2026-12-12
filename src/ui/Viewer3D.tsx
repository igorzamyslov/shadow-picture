/**
 * React shell round the imperative three.js view (`viewerEngine.ts`). The
 * engine is created once; each prop is pushed in by its own effect so that,
 * say, toggling the lamp never rebuilds piece geometry. Without WebGL the frame
 * gives way to one plain sentence.
 */

import { type JSX, useEffect, useRef, useState } from 'react';
import { type RasterImage } from '../core/raster';
import { type Assembly, type Scene, type Vec2 } from '../core/types';
import { prefersReducedMotion, readToken, type Scheme } from './theme';
import {
  SCENE_TOKENS,
  type SceneColors,
  type ViewerEngine,
  type ViewerOutlines,
  createViewer,
} from './viewerEngine';

export interface Viewer3DProps {
  /** The board to show before (or without) a solve. */
  readonly scene: Scene;
  readonly assembly: Assembly | null;
  readonly litBoard: RasterImage | null;
  readonly lampOn: boolean;
  readonly outlines: ViewerOutlines;
  /** Set when a click on the board should place the lamp. */
  readonly onBoardClick: ((p: Vec2) => void) | null;
  /** The page's scheme: the unlit room takes the page's colour. */
  readonly scheme: Scheme;
  /** Bumped to put the camera back where it started. */
  readonly resetCount: number;
}

export function Viewer3D({
  scene,
  assembly,
  litBoard,
  lampOn,
  outlines,
  onBoardClick,
  scheme,
  resetCount,
}: Viewer3DProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ViewerEngine | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    let engine: ViewerEngine;
    try {
      engine = createViewer(container);
    } catch {
      setFailed(true);
      return undefined;
    }
    engineRef.current = engine;
    const motion = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = (): void => {
      engine.setReducedMotion(motion.matches);
    };
    engine.setReducedMotion(prefersReducedMotion());
    motion.addEventListener('change', onMotion);
    return (): void => {
      motion.removeEventListener('change', onMotion);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // The solved scene wins: it carries the lamp position the solver chose.
  const shown = assembly?.scene ?? scene;
  useEffect(() => {
    engineRef.current?.setScene(shown);
  }, [shown]);

  useEffect(() => {
    engineRef.current?.setAssembly(assembly);
  }, [assembly]);

  useEffect(() => {
    engineRef.current?.setLitBoard(litBoard);
  }, [litBoard]);

  useEffect(() => {
    engineRef.current?.setLampOn(lampOn);
  }, [lampOn]);

  useEffect(() => {
    engineRef.current?.setOutlines(outlines);
  }, [outlines]);

  useEffect(() => {
    engineRef.current?.setBoardClick(onBoardClick);
  }, [onBoardClick]);

  // The scene's colours are tokens: read again whenever the scheme changes (theme.ts paints the new
  // scheme in a layout effect, before this runs).
  useEffect(() => {
    const colors = Object.fromEntries(
      Object.entries(SCENE_TOKENS).map(([key, token]) => [key, readToken(token)]),
    ) as unknown as SceneColors;
    engineRef.current?.setColors(colors);
  }, [scheme]);

  useEffect(() => {
    if (resetCount > 0) engineRef.current?.resetView();
  }, [resetCount]);

  return (
    <div ref={containerRef} className="viewer">
      {failed && (
        <p className="viewer__fallback">This browser can't draw the 3D view (it needs WebGL).</p>
      )}
    </div>
  );
}
