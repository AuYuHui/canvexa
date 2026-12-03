import type { AudioPlayer } from 'expo-audio';

/** Installs the listener before loading and retains failures until the player is ready again. */
export function bindCanvasAudioSource(player: Pick<AudioPlayer, 'addListener' | 'replace'>, uri: string,
  reportError: (error: string | null) => void,
): () => void {
  const subscription = player.addListener('playbackStatusUpdate', (status) => {
    if (status.error) reportError(status.error);
    else if (status.isLoaded) reportError(null);
  });
  try {
    player.replace({ uri });
  } catch (failure) {
    reportError(String(failure));
  }
  return () => subscription.remove();
}
