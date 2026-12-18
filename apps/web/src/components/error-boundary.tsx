import { Component, type ReactNode } from 'react';
import { ErrorState } from './states';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return (
        <main className="frame">
          <ErrorState
            title="Busync couldn’t open"
            message="Reload the page to try again."
            retry={() => window.location.reload()}
          />
        </main>
      );
    }
    return this.props.children;
  }
}
