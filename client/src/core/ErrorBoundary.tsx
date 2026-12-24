import { Button } from "@ui-sdk/react/button"
import { Component, type ReactNode } from "react"
import { EmptyState } from "./EmptyState"

type State = { failed: boolean }

/** Give it a `key` per page, so that leaving a broken page clears the error. */
export class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    if (this.props.fallback !== undefined) return this.props.fallback
    return (
      <div className="nx-page" role="alert">
        <EmptyState
          heading="h1"
          title="This page hit a problem"
          description="Your data is safe. Try again, or pick another page."
          action={<Button onClick={() => this.setState({ failed: false })}>Try again</Button>}
        />
      </div>
    )
  }
}
