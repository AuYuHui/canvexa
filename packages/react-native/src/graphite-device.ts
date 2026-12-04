import { useEffect, useState } from 'react';
import { Skia, useGpu, type SkGpuInfo, type SkGpuLostInfo } from 'react-native-skia';

const devices = new WeakMap<Promise<unknown>, number>();
let nextGeneration = 0;

export type CanvasGpuStatusKind = 'available' | 'unavailable' | 'device-lost' | 'context-failed';

export interface CanvasGpuState {
  readonly generation: number | null;
  readonly status: CanvasGpuStatusKind;
  readonly available: boolean;
  readonly backend: string;
  readonly reason: string | null;
  readonly lostInfo: SkGpuLostInfo | null;
}

export interface CanvasGpuUnavailableInfo {
  readonly status: Exclude<CanvasGpuStatusKind, 'available'>;
  readonly reason: string;
  readonly backend: string;
  readonly gpuGeneration: number | null;
  readonly lostReason?: string;
  readonly faultStage?: string;
  readonly canRetry: boolean;
}

export interface CanvasGpuFault {
  readonly stage: string;
  readonly message: string;
  readonly generation: number | null;
}

const DEFAULT_UNAVAILABLE_REASON =
  'GPU rendering is unavailable on this device. Canvexa requires Skia Graphite (Vulkan 1.1+ on Android or Metal on iOS).';

export function resolveGpuGeneration(gpu: Pick<SkGpuInfo, 'isAvailable' | 'lost'>): number | null {
  if (!gpu.isAvailable) return null;
  let generation = devices.get(gpu.lost);
  if (generation === undefined) {
    generation = ++nextGeneration;
    devices.set(gpu.lost, generation);
  }
  return generation;
}

export function resolveCanvasGpuState(
  gpu: Pick<SkGpuInfo, 'isAvailable' | 'backend' | 'error' | 'lost'>,
  lostInfo: SkGpuLostInfo | null,
  hadDevice: boolean,
): CanvasGpuState {
  const generation = resolveGpuGeneration(gpu);
  if (generation !== null) {
    return {
      generation,
      status: 'available',
      available: true,
      backend: gpu.backend,
      reason: null,
      lostInfo: null,
    };
  }
  const status: Exclude<CanvasGpuStatusKind, 'available'> = lostInfo || hadDevice ? 'device-lost' : 'unavailable';
  const reason = gpu.error?.trim()
    || lostInfo?.message?.trim()
    || (lostInfo?.reason ? `Graphics device lost (${lostInfo.reason}).` : null)
    || DEFAULT_UNAVAILABLE_REASON;
  return {
    generation: null,
    status,
    available: false,
    backend: gpu.backend,
    reason,
    lostInfo,
  };
}

export function buildGpuUnavailableInfo(
  gpu: CanvasGpuState,
  fault: CanvasGpuFault | null,
): CanvasGpuUnavailableInfo | null {
  if (!gpu.available || gpu.generation === null) {
    return {
      status: gpu.status === 'available' ? 'unavailable' : gpu.status,
      reason: gpu.reason ?? DEFAULT_UNAVAILABLE_REASON,
      backend: gpu.backend,
      gpuGeneration: null,
      ...(gpu.lostInfo?.reason ? { lostReason: gpu.lostInfo.reason } : {}),
      canRetry: true,
    };
  }
  if (fault && (fault.generation === null || fault.generation === gpu.generation)) {
    return {
      status: 'context-failed',
      reason: fault.message || `Canvas renderer failed during ${fault.stage}.`,
      backend: gpu.backend,
      gpuGeneration: gpu.generation,
      faultStage: fault.stage,
      canRetry: true,
    };
  }
  return null;
}

export function useCanvasGpuGeneration(): number | null {
  const gpu = useGpu();
  return resolveGpuGeneration(gpu);
}

export function useCanvasGpuStatus(): CanvasGpuState {
  const gpu = useGpu();
  const [lostInfo, setLostInfo] = useState<SkGpuLostInfo | null>(null);
  const [hadDevice, setHadDevice] = useState(() => gpu.isAvailable);

  useEffect(() => {
    if (!gpu.isAvailable) return;
    let active = true;
    void gpu.lost.then((info) => {
      if (!active) return;
      setHadDevice(true);
      setLostInfo(info);
    }).catch(() => {
      if (!active) return;
      setHadDevice(true);
      setLostInfo({ reason: 'unknown', message: 'Graphics device was lost.' });
    });
    return () => {
      active = false;
    };
  }, [gpu.isAvailable, gpu.lost]);

  return resolveCanvasGpuState(gpu, gpu.isAvailable ? null : lostInfo, hadDevice || gpu.isAvailable);
}

export function activeGraphiteDevice(): string | null {
  'worklet';
  const { foreground, isAvailable } = Skia.gpu;
  return foreground && isAvailable ? String(Skia.getNativeDevice()) : null;
}
