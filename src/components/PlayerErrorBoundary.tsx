import React from 'react';

interface PlayerErrorBoundaryProps {
  resetKey?: string;
  onClose: () => void;
  children: React.ReactNode;
}

interface PlayerErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  retryNonce: number;
}

export class PlayerErrorBoundary extends React.Component<
  PlayerErrorBoundaryProps,
  PlayerErrorBoundaryState
> {
  constructor(props: PlayerErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      retryNonce: 0,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<PlayerErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage:
        error?.message || 'Unexpected playback engine error interrupted this media session.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('PlayerModal runtime error caught by boundary:', error, info);
  }

  componentDidUpdate(prevProps: PlayerErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-6 text-white">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900/95 p-6 shadow-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Playback Recovery
            </p>
            <h2 className="mt-1.5 text-lg font-semibold text-white">
              Player encountered a playback glitch
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {this.state.errorMessage ||
                'The video decoder or audio processor hit an unexpected error.'}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={this.props.onClose}
                className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 cursor-pointer"
              >
                Close Player
              </button>
              <button
                type="button"
                onClick={() =>
                  this.setState((prev) => ({
                    hasError: false,
                    errorMessage: '',
                    retryNonce: prev.retryNonce + 1,
                  }))
                }
                className="min-h-[40px] rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 cursor-pointer"
              >
                Retry Video
              </button>
            </div>
          </div>
        </div>
      );
    }

    return <React.Fragment key={this.state.retryNonce}>{this.props.children}</React.Fragment>;
  }
}
