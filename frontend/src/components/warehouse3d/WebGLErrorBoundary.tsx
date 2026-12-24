import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface Props {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
}

export class WebGLErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch() {
    // Fallback renders seamlessly
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex flex-col justify-between p-4 bg-[#090f1c]">
          <div className="flex items-center gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 mb-3">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>3D WebGL viewport unavailable on this device — showing interactive 2D floor map.</span>
          </div>
          <div className="flex-1 min-h-0">{this.props.fallback}</div>
        </div>
      );
    }
    return this.props.children;
  }
}
