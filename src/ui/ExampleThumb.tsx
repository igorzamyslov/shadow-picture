/** An example drawn small: its shadow, and in the corner the picture its blocks form, if any. */

import { type JSX } from 'react';
import { type Example, type ExampleShape, OUTLINE_SIZE } from './examples';

function Shape({
  shape,
  className,
}: {
  readonly shape: ExampleShape;
  readonly className: string;
}): JSX.Element {
  const side = String(OUTLINE_SIZE);
  return (
    <svg className={className} viewBox={`0 0 ${side} ${side}`} aria-hidden="true" focusable="false">
      <path d={shape.outline} fill="currentColor" />
    </svg>
  );
}

export function ExampleThumb({ example }: { readonly example: Example }): JSX.Element {
  return (
    <span className="example-thumb">
      <Shape shape={example.picture} className="example-thumb__shadow" />
      {example.silhouette && <Shape shape={example.silhouette} className="example-thumb__blocks" />}
    </span>
  );
}
