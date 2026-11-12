import { Component, type ReactNode } from "react";

// Catches any crash while drawing a page, so the visitor sees a message and a way out instead of a
// blank screen. (React requires a class component for this.)
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="pay--page parchment-container">
        <section className="pay--card">
          <h1 className="pay--title">Something went wrong</h1>
          <p className="pay--muted">This page hit an error. Nothing was charged.</p>
          <button className="btn btn--fill btn--primary btn--md" onClick={() => window.location.reload()}>Reload</button>
        </section>
      </main>
    );
  }
}
