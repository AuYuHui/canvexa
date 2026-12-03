import { CanvasError, isJsonObject, type ElementDefinition, type ExtensionCommandDefinition, type JsonObject,
  type NativeInputAdapterManifest, type Rect } from '@canvexa/core';
import type { NativeScreenPanelInputProps } from '@canvexa/react-native';
import Slider from '@react-native-community/slider';
import { useRef, useState, type ComponentRef } from 'react';
import { Button, ScrollView, Text, TextInput, StyleSheet, View, type GestureResponderEvent } from 'react-native';

type Appearance = JsonObject & { readonly label: string; readonly level: number };
const isLevel = (value: unknown): value is number => typeof value === 'number'
  && Number.isInteger(value) && value >= 0 && value <= 100;
const isLabel = (value: unknown): value is string => typeof value === 'string' && value.length <= 48;

export const nativeControlsAdapter: NativeInputAdapterManifest = {
  adapterKey: 'example.controls.screen', adapterVersion: 1, componentKey: 'example.controls.inspector',
  regionKey: 'consumer-native-scroll', inputKind: 'panel', componentKind: 'custom-native', regionModel: 'native-child-rect',
  gestureBindingKey: 'screen-modal', supportedTransforms: ['screen'], supportedClips: ['none'],
  supportsOriginalTouchStream: true, supportEvidenceId: 'WP07.screen-controls',
};

const bounds: Rect = [0, 0, 140, 54];
export const nativeControlsCard: ElementDefinition<Appearance> = {
  type: 'example.controls-card',
  version: 1,
  defaults: { label: 'Alternate card', level: 25 },
  schema: (value): value is Appearance => isJsonObject(value) && isLabel(value.label) && isLevel(value.level),
  nativeInput: { inputAdapterKey: nativeControlsAdapter.adapterKey, componentKey: nativeControlsAdapter.componentKey,
    regionKey: nativeControlsAdapter.regionKey, mode: 'screen', inputKind: 'panel' },
  prepare: ({ label, level }) => ({
    bounds,
    draw: [
      { kind: 'rect', rect: bounds, fill: '#253459' },
      { kind: 'text', at: [14, 11], text: label, size: 16, color: '#eef5ff', paragraph: { width: 112, height: 22, maxLines: 1 } },
      { kind: 'rect', rect: [14, 37, 112, 3], fill: '#445675' },
      { kind: 'rect', rect: [14, 37, 112 * level / 100, 3], fill: '#54bba2' },
    ],
    ports: [{ id: 'in', position: [0, 27], normal: [-1, 0], direction: 'input', maxConnections: 2 }],
    semantics: { label: label + ', accent level ' + level + '%' },
  }),
};

type LevelCommand = Appearance & { readonly elementId: string; readonly elementGeneration: number };
export const applyNativeLevel: ExtensionCommandDefinition<LevelCommand> = {
  key: 'example.controls.apply-level',
  label: 'Apply card settings',
  schema: (value): value is LevelCommand => isJsonObject(value) && isLabel(value.label) && isLevel(value.level)
    && typeof value.elementId === 'string' && Number.isSafeInteger(value.elementGeneration),
  execute(transaction, { elementId, elementGeneration, label, level }, { document, scene }) {
    const card = document.elements[elementId];
    const projected = scene.elements[elementId];
    if (card?.type !== nativeControlsCard.type || projected?.elementGeneration !== elementGeneration
      || projected.locked || projected.hasLockedDescendant || !isJsonObject(card.props)) {
      throw new CanvasError('UNAVAILABLE_CONTROL_TARGET', 'Control target is unavailable');
    }
    transaction.setProps(elementId, { ...card.props, label, level });
  },
};

function report(event: string, fields: Readonly<Record<string, unknown>> = {}) {
  console.info('[Canvexa native controls]', JSON.stringify({ event, ...fields }));
}

function observeTouch(event: string, touch?: GestureResponderEvent) {
  const nativeEvent = touch?.nativeEvent;
  report(event, { target: nativeEvent?.target, touchCount: nativeEvent?.touches?.length,
    changedTouches: nativeEvent?.changedTouches?.length });
}

export function NativeControls({ regionKey, initialProps, disabled, onSubmit }: NativeScreenPanelInputProps) {
  const props = isJsonObject(initialProps) ? initialProps : nativeControlsCard.defaults;
  const savedLevel = isLevel(props.level) ? props.level : nativeControlsCard.defaults.level;
  const savedLabel = isLabel(props.label) ? props.label : nativeControlsCard.defaults.label;
  const [level, setLevel] = useState(savedLevel);
  const [draft, setDraft] = useState(savedLabel);
  const [finishing, setFinishing] = useState(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const latestDraft = useRef(savedLabel);
  const editing = useRef(false);
  const eventCount = useRef(-1);
  const pendingLevel = useRef<number | null>(null);
  const apply = (label: string, level: number) => onSubmit({ key: applyNativeLevel.key, args: { label, level } });

  return <ScrollView testID={regionKey} style={styles.scroll} contentContainerStyle={styles.content}
    scrollEnabled={!disabled} keyboardShouldPersistTaps="handled" directionalLockEnabled nestedScrollEnabled
    onScrollBeginDrag={({ nativeEvent }) => report('scroll-start', { offset: nativeEvent.contentOffset.y })}
    onScrollEndDrag={({ nativeEvent }) => report('scroll-end', { offset: nativeEvent.contentOffset.y })}
    onTouchCancel={(event) => observeTouch('scroll-touch-cancel', event)}>
    <Text style={styles.heading}>Card accent</Text>
    <Text style={styles.text}>Saved level {savedLevel}%</Text>
    <View>
      <Text style={styles.value} testID="consumer-native-draft" accessibilityLiveRegion="polite">Draft level {level}%</Text>
      <Slider testID="consumer-native-slider" accessibilityLabel="Accent level" style={styles.slider}
        minimumValue={0} maximumValue={100} step={5} value={savedLevel} disabled={disabled || finishing}
        onTouchStart={(event) => observeTouch('slider-touch-start', event)}
        onTouchEnd={(event) => observeTouch('slider-touch-end', event)}
        onTouchCancel={(event) => observeTouch('slider-touch-cancel', event)}
        onSlidingStart={(value) => report('slider-start', { value })}
        onValueChange={(value) => {
          if (isLevel(value)) setLevel(value);
        }}
        onSlidingComplete={(value) => report('slider-end', { value })} />
    </View>
    <View style={styles.field}>
      <Text style={styles.text}>Card label</Text>
      <TextInput ref={input} testID="consumer-native-panel-label" accessibilityLabel="Card label" style={styles.input}
        editable={!disabled} value={draft} maxLength={48} returnKeyType="done" submitBehavior="blurAndSubmit"
        onFocus={() => { editing.current = true; report('text-focus'); }}
        onChange={({ nativeEvent: { text, eventCount: count } }) => {
          if (count <= eventCount.current) return;
          eventCount.current = count;
          latestDraft.current = text;
          setDraft(text);
        }}
        onEndEditing={({ nativeEvent: { text } }) => {
          editing.current = false;
          latestDraft.current = text;
          setDraft(text);
          const selectedLevel = pendingLevel.current;
          pendingLevel.current = null;
          setFinishing(false);
          report('text-end', { finishing: selectedLevel !== null });
          if (selectedLevel !== null) apply(text, selectedLevel);
        }} />
    </View>
    <Button title="Apply settings" testID="consumer-native-apply"
      disabled={disabled || finishing || (level === savedLevel && draft === savedLabel)} onPress={(event) => {
      observeTouch('button-press', event);
      if (editing.current || input.current?.isFocused()) {
        pendingLevel.current = level;
        setFinishing(true);
        input.current?.blur();
        return;
      }
      apply(latestDraft.current, level);
    }} />
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, maxHeight: 204, backgroundColor: '#fff', borderRadius: 10 },
  content: { padding: 18, gap: 16 },
  heading: { color: '#142135', fontSize: 18, fontWeight: '700' },
  text: { color: '#384b61', fontSize: 15, lineHeight: 23 },
  value: { color: '#142135', fontSize: 15, fontWeight: '600' },
  slider: { width: '100%', height: 48 },
  field: { gap: 6 },
  input: { minHeight: 46, borderWidth: 1, borderColor: '#8195b0', borderRadius: 6, color: '#142135', paddingHorizontal: 10 },
});
