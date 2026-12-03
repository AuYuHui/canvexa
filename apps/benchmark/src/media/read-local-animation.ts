import type { AssetRecord } from '@canvexa/core';
import { File } from 'expo-file-system';

export async function readLocalAnimation(asset: AssetRecord, limit: number, signal: AbortSignal) {
  if (signal.aborted) return null;
  const file = new File(asset.uri);
  if (!file.exists || file.size < 1 || file.size > limit) return null;
  const bytes = await file.bytes();
  return signal.aborted ? null : bytes;
}
