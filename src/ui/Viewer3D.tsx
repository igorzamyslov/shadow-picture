/**
 * React shell round the imperative three.js view (`viewerEngine.ts`). The
 * engine is created once; each prop is pushed in by its own effect so that,
 * say, toggling the lamp never rebuilds piece geometry.
 */

import { type JSX, useEffect, useRef } from 'react';
import { type RasterImage } from '../core/raster';
import { type Assembly, type Scene, type Vec2 } from '../core/types';
import { type ViewerEngine, type ViewerOutlines, createViewer } from './viewerEngine';

export interface Viewer3DProps {
  /** The board to show before (or without) a solve. */
  readonly scene: Scene;
  readonly assembly: Assembly | null;
  readonly litBoard: RasterImage | null;
  readonly lampOn: boolean;
  readonly outlines: ViewerOutlines;
  /** Set when a click on the board should place the lamp. */
  readonly onBoardClick: ((p: Vec2) => void) | null;
}

export function Viewer3D({ scene, assembly, litBoard, lampOn, outlines, onBoardClick }: Viewer3DProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ViewerEngine | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const engine = createViewer(container);
    engineRef.current = engine;
    return (): void => {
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

  return <div ref={containerRef} className="viewer" />;
}
