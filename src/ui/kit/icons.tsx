/**
 * Inline SVG icons on a 24 px grid in `currentColor`, the insert generator's way (its
 * src/kit/icons.tsx): hidden from assistive technology, the control beside them names the thing.
 * Never emoji, never text characters as icons.
 */

import { type JSX } from 'react';

interface Drawing {
  readonly stroke: number;
  readonly shapes: JSX.Element;
}

const DRAWINGS = {
  check: { stroke: 2.4, shapes: <path d="M5 12.5l4.5 4.5L19 7.5" /> },
  'chevron-down': { stroke: 2.2, shapes: <path d="M6 9l6 6 6-6" /> },
  close: { stroke: 2.4, shapes: <path d="M6 6l12 12M18 6L6 18" /> },
  download: {
    stroke: 2,
    shapes: (
      <>
        <path d="M12 4v11" />
        <path d="M7 10l5 5 5-5" />
        <path d="M5 20h14" />
      </>
    ),
  },
  upload: {
    stroke: 2,
    shapes: (
      <>
        <path d="M12 16V5" />
        <path d="M7 10l5-5 5 5" />
        <path d="M5 20h14" />
      </>
    ),
  },
  alert: {
    stroke: 2.2,
    shapes: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.5" />
      </>
    ),
  },
  warn: {
    stroke: 2.2,
    shapes: (
      <>
        <path d="M12 8v5" />
        <path d="M12 16.5v.5" />
        <path d="M10.3 3.9L2.6 17.3A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.7L13.7 3.9a2 2 0 0 0-3.4 0z" />
      </>
    ),
  },
  arc: { stroke: 2.4, shapes: <path d="M12 3a9 9 0 1 0 9 9" /> },
  image: {
    stroke: 2,
    shapes: (
      <>
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
        <circle cx="9" cy="10" r="1.8" />
        <path d="M20.5 16l-5-5-9.5 8.5" />
      </>
    ),
  },
  undo: {
    stroke: 2,
    shapes: (
      <>
        <path d="M9 14L4 9l5-5" />
        <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
      </>
    ),
  },
  redo: {
    stroke: 2,
    shapes: (
      <>
        <path d="M15 14l5-5-5-5" />
        <path d="M20 9H10a6 6 0 0 0 0 12h3" />
      </>
    ),
  },
  shuffle: {
    stroke: 2,
    shapes: (
      <>
        <path d="M16 4h4v4" />
        <path d="M4 20L20 4" />
        <path d="M20 16v4h-4" />
        <path d="M14.5 14.5L20 20" />
        <path d="M4 4l5 5" />
      </>
    ),
  },
  refresh: {
    stroke: 2,
    shapes: (
      <>
        <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
        <path d="M8 16H3v5" />
      </>
    ),
  },
  bulb: {
    stroke: 2,
    shapes: (
      <>
        <path d="M9 18h6M10 21h4" />
        <path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" />
      </>
    ),
  },
} as const satisfies Record<string, Drawing>;

export type IconName = keyof typeof DRAWINGS;

export function Icon({
  name,
  size = 18,
}: {
  readonly name: IconName;
  readonly size?: number;
}): JSX.Element {
  const drawing: Drawing = DRAWINGS[name];
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={drawing.stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {drawing.shapes}
    </svg>
  );
}

/** The app's mark: a lamp (a disc) and the long shadow it throws, on ink. */
export function Logo(): JSX.Element {
  return (
    <span className="hd-logo" aria-hidden="true">
      <svg width="28" height="28" viewBox="0 0 28 28">
        <rect width="28" height="28" rx="8" fill="var(--ink)" />
        <path d="M11 14 L24 9 L24 19 Z" fill="var(--muted)" opacity="0.55" />
        <circle cx="10" cy="14" r="4.2" fill="var(--page)" />
      </svg>
    </span>
  );
}
