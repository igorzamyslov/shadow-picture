/**
 * The 3D view arrives after the page, so it can fail to arrive (the connection dropped, or a new
 * version of the page was published meanwhile). Then its owner shows the flat view instead, and the
 * rest of the page goes on working: the blocks can still be worked out and downloaded.
 */

import { Component, type ReactNode } from 'react';

interface Props {
  readonly children: ReactNode;
  readonly onFail: () => void;
}

interface State {
  readonly failed: boolean;
}

export class ViewerBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onFail();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
