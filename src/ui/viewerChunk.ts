/** The 3D view, fetched on its own. */

import { type ComponentType, lazy } from 'react';
import { type Viewer3DProps } from './Viewer3D';

/**
 * three.js is two thirds of the app and nothing shows it before there is a picture, so it comes on
 * its own: fetched as soon as a picture is chosen, while the blocks are worked out.
 */
let viewerChunk: Promise<{ readonly default: ComponentType<Viewer3DProps> }> | null = null;
function loadViewer(): NonNullable<typeof viewerChunk> {
  viewerChunk ??= import('./Viewer3D').then(
    (m) => ({ default: m.Viewer3D }),
    (e: unknown) => {
      // A fetch ahead that failed is tried again when the view is drawn.
      viewerChunk = null;
      throw e;
    },
  );
  return viewerChunk;
}
export const Viewer3D = lazy(loadViewer);
export const preloadViewer = (): void => {
  loadViewer().catch(() => undefined);
};
