/**
 * The 3D view arrives after the page, so it can fail to arrive (the connection dropped, or a new
 * version of the page was published meanwhile). Then the frame says so in one sentence and the rest
 * of the page goes on working: the blocks can still be worked out and downloaded.
 */

import { Component, type ReactNode } from 'react';

interface Props {
  readonly children: ReactNode;
}

interface State {
  readonly failed: boolean;
}

export class ViewerBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="viewer">
        <p className="viewer__fallback" role="alert">
          The 3D view did not load. Reload the page to see it; the download works without it.
        </p>
      </div>
    );
  }
}
