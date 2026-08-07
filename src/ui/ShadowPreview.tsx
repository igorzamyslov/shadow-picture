/**
 * The wall, flat on, as it would actually look.
 *
 * This is the panel to trust: it is the soft shadow under a bulb of the stated
 * diameter, not a point-light idealisation. The target outline can be overlaid
 * to show where the shadow falls short.
 */

import { type JSX, useEffect, useRef } from 'react';
import { type Mask } from '../core/raster';

export interface ShadowPreviewProps {
  readonly preview: { width: number; height: number; data: Uint8ClampedArray } | null;
  readonly target: Mask | null;
  readonly showTarget: boolean;
}

export function ShadowPreview({ preview, target, showTarget }: ShadowPreviewProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !preview) return;
    canvas.width = preview.width;
    canvas.height = preview.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(preview.width, preview.height);
    image.data.set(preview.data);
    ctx.putImageData(image, 0, 0);

    if (showTarget && target) {
      // Outline only — a filled overlay would hide the very thing being judged.
      ctx.save();
      ctx.strokeStyle = 'rgba(220, 60, 60, 0.85)';
      ctx.lineWidth = Math.max(1, preview.width / 400);
      ctx.beginPath();
      for (let y = 0; y < target.height; y++) {
        for (let x = 0; x < target.width; x++) {
          const inside = target.data[y * target.width + x] === 1;
          if (!inside) continue;
          const right = x + 1 < target.width && target.data[y * target.width + x + 1] === 1;
          const down = y + 1 < target.height && target.data[(y + 1) * target.width + x] === 1;
          const sx = (x / target.width) * preview.width;
          const sy = (y / target.height) * preview.height;
          const dx = preview.width / target.width;
          const dy = preview.height / target.height;
          if (!right) {
            ctx.moveTo(sx + dx, sy);
            ctx.lineTo(sx + dx, sy + dy);
          }
          if (!down) {
            ctx.moveTo(sx, sy + dy);
            ctx.lineTo(sx + dx, sy + dy);
          }
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  }, [preview, target, showTarget]);

  if (!preview) {
    return <div className="preview preview--empty">No shadow yet.</div>;
  }
  return (
    <div className="preview">
      <canvas ref={canvasRef} />
    </div>
  );
}
