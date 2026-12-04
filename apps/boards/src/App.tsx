import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StatusBar, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  BoardRepository, createExpoBoardFileAdapter,
  type BoardMeta,
} from './storage';
import { BoardScreen } from './screens/BoardScreen';
import { GalleryScreen } from './screens/GalleryScreen';
import { CANVAS_PRESETS, LIGHT_THEME } from './components/ui/theme';

export function App() {
  const repository = useMemo(() => new BoardRepository(createExpoBoardFileAdapter()), []);
  const [boards, setBoards] = useState<readonly BoardMeta[]>([]);
  const [activeBoard, setActiveBoard] = useState<BoardMeta | null>(null);
  const [ready, setReady] = useState(false);

  const refreshBoards = useCallback(async () => {
    const listed = await repository.listBoards();
    setBoards(listed);
  }, [repository]);

  useEffect(() => {
    let mounted = true;
    void repository.listBoards()
      .then(async (existing) => {
        if (!mounted) return;
        if (existing.length === 0) {
          await repository.createBoard({ title: 'Welcome Brainstorm', templateId: 'brainstorm' });
          const seeded = await repository.listBoards();
          if (mounted) setBoards(seeded);
        } else {
          setBoards(existing);
        }
      })
      .finally(() => {
        if (mounted) setReady(true);
      });
    return () => {
      mounted = false;
    };
  }, [repository]);

  const handleBoardUpdated = useCallback((updated: BoardMeta) => {
    setActiveBoard((cur) => (cur && cur.id === updated.id ? updated : cur));
    setBoards((prev) => {
      const exists = prev.some((item) => item.id === updated.id);
      const next = exists
        ? prev.map((item) => (item.id === updated.id ? updated : item))
        : [updated, ...prev];
      return [...next].sort((a, b) => b.updatedAt - a.updatedAt);
    });
  }, []);

  const handleOpenBoard = useCallback((meta: BoardMeta) => {
    setActiveBoard(meta);
    void refreshBoards();
  }, [refreshBoards]);

  const handleBackToGallery = useCallback(() => {
    setActiveBoard(null);
    void refreshBoards();
  }, [refreshBoards]);

  const isDarkStatusBar = activeBoard
    ? CANVAS_PRESETS[activeBoard.backgroundPreset].isDark
    : false;

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar barStyle={isDarkStatusBar ? 'light-content' : 'dark-content'} />
        {!ready ? (
          <View style={[styles.splash, { backgroundColor: LIGHT_THEME.screenBg }]}>
            <ActivityIndicator size="large" color={LIGHT_THEME.accent} />
          </View>
        ) : activeBoard ? (
          <BoardScreen
            key={activeBoard.id}
            board={activeBoard}
            repository={repository}
            onBack={handleBackToGallery}
            onBoardUpdated={handleBoardUpdated}
            onOpenBoard={handleOpenBoard}
          />
        ) : (
          <GalleryScreen
            boards={boards}
            repository={repository}
            onOpenBoard={handleOpenBoard}
            onBoardsChanged={refreshBoards}
          />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default App;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
