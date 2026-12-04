import type { CameraCenter, CameraPose, CanvasEngine } from '@canvexa/core';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import { CanvasBackgroundRegistrationContext, type CanvasBackgroundConfig } from './canvas-background.js';
import { CanvasRuntime, type CanvasRuntimeOptions } from './canvas-runtime.js';
import type { CanvasGraphiteFrame } from './graphite-canvas.js';

export interface CanvasUiSurfaceBridge {
  readonly camera: Pick<SharedValue<CameraPose>, 'get'>;
  readonly frame: Pick<SharedValue<CanvasGraphiteFrame>, 'get'>;
  readonly onNavigate?: (center: CameraCenter) => void;
}

export interface CanvasContextValue {
  readonly engine: CanvasEngine;
  readonly runtime: CanvasRuntime;
  readonly getUiBridge: () => CanvasUiSurfaceBridge | null;
  readonly registerUiBridge: (bridge: CanvasUiSurfaceBridge | null) => void;
  readonly subscribeUiBridge: (listener: () => void) => () => void;
}

export const CanvasContext = createContext<CanvasContextValue | null>(null);

export interface CanvasProviderProps extends CanvasRuntimeOptions {
  readonly engine: CanvasEngine;
  readonly runtime?: CanvasRuntime;
  readonly children?: ReactNode;
}

/**
 * Provides a single engine-backed CanvasRuntime to CanvasView, <Background />,
 * context-aware widgets, and all §13.1 selector hooks without frame-level context rerenders.
 */
export function CanvasProvider({
  engine,
  runtime: externalRuntime,
  initialCamera,
  initialViewport,
  initialTool,
  initialBackground,
  viewportThrottleMs,
  resourceLedger,
  now,
  scheduleTimer,
  cancelTimer,
  children,
}: CanvasProviderProps) {
  const [ownedRuntime] = useState<CanvasRuntime | null>(() => (externalRuntime ? null : new CanvasRuntime(engine, {
    initialCamera,
    initialViewport,
    initialTool,
    initialBackground,
    viewportThrottleMs,
    resourceLedger,
    now,
    scheduleTimer,
    cancelTimer,
  })));

  const runtime = externalRuntime ?? ownedRuntime!;
  const uiBridgeRef = useRef<CanvasUiSurfaceBridge | null>(null);
  const uiBridgeListenersRef = useRef(new Set<() => void>());

  useEffect(() => {
    if (!ownedRuntime) return;
    return () => { ownedRuntime.dispose(); };
  }, [ownedRuntime]);

  const registerBackground = useCallback((config: CanvasBackgroundConfig | null) => {
    runtime.setBackground(config);
  }, [runtime]);

  const value = useMemo<CanvasContextValue>(() => ({
    engine: runtime.engine,
    runtime,
    getUiBridge: () => uiBridgeRef.current,
    registerUiBridge: (bridge) => {
      if (uiBridgeRef.current === bridge) return;
      uiBridgeRef.current = bridge;
      for (const listener of [...uiBridgeListenersRef.current]) listener();
    },
    subscribeUiBridge: (listener) => {
      uiBridgeListenersRef.current.add(listener);
      return () => { uiBridgeListenersRef.current.delete(listener); };
    },
  }), [runtime]);

  return (
    <CanvasContext.Provider value={value}>
      <CanvasBackgroundRegistrationContext.Provider value={registerBackground}>
        {children}
      </CanvasBackgroundRegistrationContext.Provider>
    </CanvasContext.Provider>
  );
}

export function useOptionalCanvasContext(): CanvasContextValue | null {
  return useContext(CanvasContext);
}

export function useCanvasContext(): CanvasContextValue {
  const ctx = useContext(CanvasContext);
  if (!ctx) {
    throw new Error('Canvexa hooks must be used inside <CanvasProvider> or <CanvasView engine={engine}>.');
  }
  return ctx;
}
