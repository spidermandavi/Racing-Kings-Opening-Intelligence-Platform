import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null };

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Opening Intelligence application error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="fatal-error-screen">
          <section className="fatal-error-card">
            <div className="brand-mark">RK</div>
            <p className="eyebrow">APPLICATION ERROR</p>
            <h1>The Opening Explorer could not start.</h1>
            <p>The page encountered an error while rendering. Your saved browser data has not been intentionally cleared.</p>
            <pre>{this.state.error.message}</pre>
            <button className="button primary" onClick={() => window.location.reload()}>Reload application</button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
