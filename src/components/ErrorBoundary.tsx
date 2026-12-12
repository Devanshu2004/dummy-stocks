import { Component, type ReactNode } from 'react'

/** Shows an explanation instead of a blank page when something breaks. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <section className="broken">
        <h1>This page stopped working</h1>
        <p>Your portfolio is still saved in this browser. Reload to try again. If it keeps happening, check that the browser lets this site save data, because private browsing can block it.</p>
        <button type="button" className="primary" onClick={() => location.reload()}>Reload</button> <a href="/">Go to Home</a>
      </section>
    )
  }
}
