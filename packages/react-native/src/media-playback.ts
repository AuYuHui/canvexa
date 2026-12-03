import type { CanvasEngine, CanvasMediaTarget } from '@canvexa/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

type ResolveTarget = (engine: CanvasEngine, elementId: string) => CanvasMediaTarget | null;

function current(engine: CanvasEngine, target: CanvasMediaTarget, resolve: ResolveTarget) {
  return resolve(engine, target.elementId)?.key === target.key;
}

export function useCanvasMediaRoute(engine: CanvasEngine, target: CanvasMediaTarget, resolve: ResolveTarget,
  onInvalidated?: () => void,
) {
  const retired = useRef(false);
  const [closed, setClosed] = useState(false);
  useLayoutEffect(() => {
    const verify = () => {
      if (retired.current || current(engine, target, resolve)) return;
      retired.current = true;
      setClosed(true);
      onInvalidated?.();
    };
    const unsubscribe = engine.subscribeDocument(verify);
    verify();
    return unsubscribe;
  }, [engine, target, resolve, onInvalidated]);
  return !closed && current(engine, target, resolve);
}

export function useCanvasMediaActivity(engine: CanvasEngine, target: CanvasMediaTarget, resolve: ResolveTarget, pause: () => void) {
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const lifecycle = AppState.addEventListener('change', (state) => {
      if (state !== 'active') pause();
      setForeground(state === 'active');
    });
    const unsubscribe = engine.subscribeDocument(() => {
      if (!current(engine, target, resolve)) pause();
    });
    if (AppState.currentState !== 'active' || !current(engine, target, resolve)) pause();
    return () => {
      mounted.current = false;
      lifecycle.remove();
      unsubscribe();
    };
  }, [engine, target, resolve, pause]);
  return {
    foreground,
    isMounted: () => mounted.current,
    canControl: () => mounted.current && AppState.currentState === 'active' && current(engine, target, resolve),
  };
}
