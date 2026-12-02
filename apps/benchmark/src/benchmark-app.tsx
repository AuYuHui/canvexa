import { Canvas, Circle, Fill, Path, RoundedRect, Skia } from 'react-native-skia';
import { StatusBar, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

export function BenchmarkApp() {
  const { width, height } = useWindowDimensions();
  const frameSize = Math.max(1, Math.min(width - 48, height - 220, 440));
  const gpuAvailable = Skia.gpu.isAvailable;

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.screen}>
        <View style={styles.content}>
          <Text style={styles.heading}>Canvexa Benchmark</Text>
          <Text style={styles.caption}>Skia V3 / Graphite · smoke test</Text>
          {gpuAvailable ? (
            <Canvas
              accessibilityLabel="Skia smoke scene"
              style={{ width: frameSize, height: frameSize }}
              testID="skia-smoke-scene"
            >
              <Fill color="#1a2533" />
              <Path
                path={`M ${frameSize * 0.32} ${frameSize * 0.34}
                  C ${frameSize * 0.65} ${frameSize * 0.26}
                    ${frameSize * 0.35} ${frameSize * 0.74}
                    ${frameSize * 0.68} ${frameSize * 0.66}`}
                color="#a9b9ca"
                strokeWidth={3}
                style="stroke"
              />
              <RoundedRect
                x={frameSize * 0.14}
                y={frameSize * 0.18}
                width={frameSize * 0.24}
                height={frameSize * 0.28}
                r={12}
                color="#a6e3a1"
              />
              <Circle
                cx={frameSize * 0.72}
                cy={frameSize * 0.65}
                r={frameSize * 0.14}
                color="#89b4fa"
              />
            </Canvas>
          ) : (
            <Text accessibilityRole="alert" style={styles.error} testID="gpu-unavailable">
              Graphite GPU unavailable on this device.
            </Text>
          )}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#101722',
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 24,
  },
  heading: {
    color: '#f1f5fa',
    fontSize: 24,
    fontWeight: '700',
  },
  caption: {
    color: '#bdccdb',
    marginBottom: 8,
  },
  error: {
    color: '#ffc2be',
    textAlign: 'center',
  },
});
