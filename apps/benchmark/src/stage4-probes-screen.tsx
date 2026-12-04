import { DefaultGpuUnavailableView, type CanvasGpuUnavailableInfo } from '@canvexa/react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Control } from './control';
import { runLedgerRemountSoakProbe, type LedgerRemountSoakReport } from './fixtures/stage4-probes';

type FallbackMode = CanvasGpuUnavailableInfo['status'];

export function Stage4ProbesScreen({ onBack }: { readonly onBack: () => void }) {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<LedgerRemountSoakReport | null>(null);
  const [previewFallback, setPreviewFallback] = useState<FallbackMode | null>(null);
  const [fallbackLog, setFallbackLog] = useState('Idle');

  const runSoak = useCallback(async () => {
    setRunning(true);
    try {
      const result = await runLedgerRemountSoakProbe(20);
      setReport(result);
      console.info('[Canvexa Stage4 Ledger Soak]', JSON.stringify(result));
    } finally {
      setRunning(false);
    }
  }, []);

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Control label="Back" testID="stage4-back" onPress={onBack} />
        <Text accessibilityRole="header" style={styles.title}>Stage 4 Probes</Text>
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>20-Cycle Remount & CanvasResourceLedger Probe</Text>
          <Control
            label={running ? 'Running 20 cycles…' : 'Run 20-cycle ledger soak'}
            testID="run-20-cycle-ledger-probe"
            disabled={running}
            onPress={() => { void runSoak(); }}
          />
          {report ? (
            <Text style={styles.status} testID="ledger-probe-result">
              {report.passed ? 'PASS' : 'FAIL'} · {report.cycles} cycles · live={report.live} · bytes={report.totalBytes}
              {' · '}disposed={report.disposedHandles} · leaked={report.leakedHandles} · peakLive={report.peakLive}
            </Text>
          ) : (
            <Text style={styles.status} testID="ledger-probe-result">Not run yet</Text>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>GPU-Unavailable / Device-Lost Fallback UI Preview</Text>
          <View style={styles.row}>
            <Control
              label="Unavailable"
              testID="preview-gpu-unavailable"
              selected={previewFallback === 'unavailable'}
              onPress={() => setPreviewFallback(previewFallback === 'unavailable' ? null : 'unavailable')}
            />
            <Control
              label="Device Lost"
              testID="preview-gpu-device-lost"
              selected={previewFallback === 'device-lost'}
              onPress={() => setPreviewFallback(previewFallback === 'device-lost' ? null : 'device-lost')}
            />
            <Control
              label="Context Failed"
              testID="preview-gpu-context-failed"
              selected={previewFallback === 'context-failed'}
              onPress={() => setPreviewFallback(previewFallback === 'context-failed' ? null : 'context-failed')}
            />
          </View>
          <Text style={styles.status} testID="gpu-fallback-preview-log">{fallbackLog}</Text>
          {previewFallback ? (
            <View style={styles.previewFrame}>
              <DefaultGpuUnavailableView
                status={previewFallback}
                reason={previewFallback === 'device-lost'
                  ? 'Simulated Vulkan/Metal driver reset during foreground resume.'
                  : previewFallback === 'context-failed'
                    ? 'Simulated submit-stage recording failure on active GPU generation.'
                    : 'Simulated non-Vulkan / GPU-unavailable device.'}
                backend="Graphite"
                gpuGeneration={previewFallback === 'context-failed' ? 1 : null}
                faultStage={previewFallback === 'context-failed' ? 'submit' : undefined}
                lostReason={previewFallback === 'device-lost' ? 'unknown' : undefined}
                canRetry
                retry={() => {
                  setFallbackLog(`Retry triggered from ${previewFallback}`);
                  setPreviewFallback(null);
                }}
                onAccessDocument={() => setFallbackLog('Document access recovery invoked')}
                onExportDocument={() => setFallbackLog('Document export recovery invoked')}
              />
            </View>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#101722', paddingHorizontal: 16, gap: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 6 },
  title: { color: '#f1f5fa', fontSize: 21, fontWeight: '700' },
  body: { gap: 16, paddingBottom: 24 },
  section: { backgroundColor: '#172234', borderRadius: 10, padding: 14, gap: 10, borderWidth: 1, borderColor: '#2a3c57' },
  sectionTitle: { color: '#e8f0fb', fontSize: 15, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  status: { color: '#b7c9e2', fontSize: 13 },
  previewFrame: { height: 320, borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: '#364d70' },
});
