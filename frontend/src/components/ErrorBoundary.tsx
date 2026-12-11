import { Component, type ErrorInfo, type ReactNode } from 'react';
import { tr } from '../lib/ui-text';

interface Props {
  children: ReactNode;
  /** Changing this value resets the boundary (e.g. route pathname). */
  resetKey?: string;
}

interface State {
  failed: boolean;
}

/** Catches render errors so the user sees a clear message instead of a white screen. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto my-12 max-w-md rounded-md border border-status-danger-border bg-status-danger-bg p-6 text-center">
        <h1 className="text-lg font-semibold text-status-danger-fg">{tr('Something went wrong', 'حدث خطأ ما')}</h1>
        <p className="mt-2 text-sm text-status-danger-fg">
          {tr('This page could not be displayed. Please try again or reload the page.', 'تعذر عرض هذه الصفحة. أعد المحاولة أو أعد تحميل الصفحة.')}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <button
            type="button"
            className="rounded-md border border-border bg-surface-panel px-3 py-1.5 text-sm"
            onClick={() => this.setState({ failed: false })}
          >
            {tr('Try again', 'إعادة المحاولة')}
          </button>
          <button
            type="button"
            className="rounded-md border border-border bg-surface-panel px-3 py-1.5 text-sm"
            onClick={() => window.location.reload()}
          >
            {tr('Reload page', 'إعادة تحميل الصفحة')}
          </button>
        </div>
      </div>
    );
  }
}
