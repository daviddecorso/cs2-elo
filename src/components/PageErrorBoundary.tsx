import { Component, type ReactNode } from "react";

interface PageErrorBoundaryProps {
    children: ReactNode;
}

interface PageErrorBoundaryState {
    error: Error | null;
}

/** Keeps a failing page from unmounting the whole app; key it on the route so navigating resets it. */
export class PageErrorBoundary extends Component<PageErrorBoundaryProps, PageErrorBoundaryState> {
    state: PageErrorBoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): PageErrorBoundaryState {
        return { error };
    }

    componentDidCatch(error: Error) {
        console.error(error);
    }

    render() {
        if (!this.state.error) return this.props.children;
        return (
            <div className="py-16 text-center space-y-3">
                <p className="text-sm text-fg">Something went wrong loading this page.</p>
                <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="text-xs font-mono text-accent hover:underline cursor-pointer"
                >
                    Reload
                </button>
            </div>
        );
    }
}
