/**
 * The flat view: the board straight on with its shadow, the picture's outline, and the places where
 * the two differ. A plain 2D canvas, so it also stands in for the 3D view where that cannot be drawn.
 */

import { type JSX, type MouseEvent, useEffect, useMemo, useRef } from 'react';
import { type Mask, gridAtResolution } from '../core/raster';
import { type Assembly, type Scene, type Vec2 } from '../core/types';
import { type FlatColors, flatMarks, paintFlat, rgb } from './flat';
import { boardMask, maskOutline } from './pictures';
import { readToken } from './theme';

export interface FlatViewProps {
  /** The board to show before (or without) a result. */
  readonly scene: Scene;
  readonly assembly: Assembly | null;
  /** The picture the result was made from, or the present one while there is none. */
  readonly picture: Mask | null;
  /** Set when a click on the board should place the lamp. */
  readonly onBoardClick: ((p: Vec2) => void) | null;
}

/** The canvas's longer side: sharp on a large screen, and still quick to fill. */
const LONG_PX = 1600;
/** The outline's points come from a mask with this many pixels along the board. */
const OUTLINE_STEPS = 800;
const LINE_PX = 3;

const readColors = (): FlatColors => ({
  lit: rgb(readToken('--scene-flat-lit')),
  shadow: rgb(readToken('--scene-flat-shadow')),
  leak: rgb(readToken('--scene-flat-leak')),
  spill: rgb(readToken('--scene-flat-spill')),
});

export function FlatView({ scene, assembly, picture, onBoardClick }: FlatViewProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { board } = assembly?.scene ?? scene;
  const marks = useMemo(
    () => (assembly && picture ? flatMarks(assembly, picture) : null),
    [assembly, picture],
  );
  const outline = useMemo(() => {
    if (!picture) return null;
    const grid = gridAtResolution(board, Math.max(board.width, board.height) / OUTLINE_STEPS);
    return maskOutline(boardMask(picture, grid), board);
  }, [picture, board]);
  const scale = LONG_PX / Math.max(board.width, board.height);
  const width = Math.round(board.width * scale);
  const height = Math.round(board.height * scale);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const field = assembly?.shadow?.field ?? { width: 1, height: 1, data: [0] };
    const board2d = document.createElement('canvas');
    board2d.width = field.width;
    board2d.height = field.height;
    const small = board2d.getContext('2d');
    if (!small) return;
    const pixels = small.createImageData(field.width, field.height);
    pixels.data.set(paintFlat(field, marks, readColors()).data);
    small.putImageData(pixels, 0, 0);
    ctx.drawImage(board2d, 0, 0, width, height);
    if (!outline) return;
    ctx.beginPath();
    for (let i = 0; i < outline.length; i += 4) {
      const at = (k: number): number => outline[i + k] ?? 0;
      ctx.moveTo(width / 2 + at(0) * scale, height / 2 - at(1) * scale);
      ctx.lineTo(width / 2 + at(2) * scale, height / 2 - at(3) * scale);
    }
    ctx.lineCap = 'square';
    // Light over dark, so the line shows on the lit board as well as in the shadow.
    ctx.lineWidth = 3 * LINE_PX;
    ctx.strokeStyle = readToken('--scene-flat-shadow');
    ctx.stroke();
    ctx.lineWidth = LINE_PX;
    ctx.strokeStyle = readToken('--scene-flat-outline');
    ctx.stroke();
  }, [assembly, marks, outline, scale, width, height]);

  const place = (event: MouseEvent<HTMLCanvasElement>): void => {
    if (!onBoardClick) return;
    const box = event.currentTarget.getBoundingClientRect();
    onBoardClick({
      x: ((event.clientX - box.left) / box.width - 0.5) * board.width,
      y: (0.5 - (event.clientY - box.top) / box.height) * board.height,
    });
  };

  const found = [
    ...(marks && marks.leaks > 0 ? ['light inside the picture'] : []),
    ...(marks && marks.spills > 0 ? ['shadow outside it'] : []),
  ];
  return (
    <div className="flat">
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        role="img"
        aria-label={`The shadow seen straight on, with the picture's outline.${
          found.length > 0
            ? ` Marked: ${found.join(' and ')}.`
            : marks
              ? ' Nothing to mark: the two match.'
              : ''
        }`}
        data-places-lamp={onBoardClick ? 'true' : undefined}
        onClick={place}
      />
    </div>
  );
}

/** What the two marks mean. */
export function FlatLegend(): JSX.Element {
  return (
    <ul className="legend">
      <li className="legend__item">
        <span className="legend__swatch" data-mark="leak" aria-hidden="true" />
        Light inside the picture
      </li>
      <li className="legend__item">
        <span className="legend__swatch" data-mark="spill" aria-hidden="true" />
        Shadow outside it
      </li>
    </ul>
  );
}
