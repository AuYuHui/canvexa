import { prepareCanvasScene, type CanvasSceneSource, type SdkPreparationCache, type SdkPreparationCounts } from '@canvexa/react-native';
import type { SkImage } from 'react-native-skia';
import { preloadedTile } from './sdk-images';

export * from '@canvexa/react-native';

export function prepareSdkScene(
  engine: CanvasSceneSource, tile: SkImage, indexViewport: boolean, selectionTools: boolean, cache?: SdkPreparationCache,
  report?: (counts: SdkPreparationCounts) => void,
) {
  return prepareCanvasScene(engine, { indexViewport, selectionTools, cache, report,
    bootstrapImage: (asset) => preloadedTile(asset) ? tile : null });
}
