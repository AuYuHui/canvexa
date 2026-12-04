import { isCanvasInspectorValue, type CanvasInspectorModel, type CanvasInspectorValue, type JsonObject } from '@canvexa/core';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useOptionalCanvasContext } from './canvas-provider.js';
import { CanvasToolbar } from './canvas-widgets.js';

const NOOP_SUB = () => () => {};

export interface CanvasInspectorProps {
  readonly model?: CanvasInspectorModel | null;
  /** Return a user-facing message to retain the draft after a command rejection. */
  readonly onApply?: (changes: JsonObject) => string | undefined;
  readonly onCancel?: () => void;
  readonly testID?: string;
}

interface ResolvedCanvasInspectorProps {
  readonly model: CanvasInspectorModel;
  readonly onApply: (changes: JsonObject) => string | undefined;
  readonly onCancel: () => void;
  readonly testID?: string;
}

type Draft = Readonly<Record<string, string | boolean>>;
type Field = CanvasInspectorModel['fields'][number];

function editableValue(field: Field, value: Draft[string]): CanvasInspectorValue | undefined {
  const parsed = field.kind === 'number' && typeof value === 'string' && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())
    ? Number(value) : value;
  return isCanvasInspectorValue(field, parsed) ? parsed : undefined;
}

function collectChanges(model: CanvasInspectorModel, draft: Draft) {
  const changes: [string, CanvasInspectorValue][] = [];
  for (const field of model.fields) {
    const value = editableValue(field, draft[field.key]);
    if (value === undefined) return { error: `${field.label} has an invalid value.` };
    if (value !== field.value) changes.push([field.key, value]);
  }
  return { changes: Object.fromEntries(changes) };
}

const actions = [
  { id: 'cancel', label: 'Cancel' }, { id: 'apply', label: 'Apply' },
] as const;

/** Mount for a captured model (or connect automatically to CanvasProvider) and remove after applying or cancelling. */
export function CanvasInspector({ model, onApply, onCancel, testID }: CanvasInspectorProps) {
  const ctx = useOptionalCanvasContext();
  const contextModel = useSyncExternalStore(
    useCallback((cb: () => void) => (ctx ? ctx.runtime.subscribeInspector(cb) : NOOP_SUB()), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getInspector().model : null), [ctx]),
    useCallback(() => (ctx ? ctx.runtime.getInspector().model : null), [ctx]),
  );
  const resolvedModel = model !== undefined ? model : contextModel;
  if (!resolvedModel) return null;
  const resolvedOnApply = onApply ?? (ctx ? (changes: JsonObject) => ctx.runtime.applyInspectorChanges(changes) : () => undefined);
  const resolvedOnCancel = onCancel ?? (ctx ? () => ctx.runtime.closeInspector() : () => {});
  const { stamp, extensionRevision, elementId, elementGeneration } = resolvedModel;
  const key = [stamp.documentId, stamp.documentGeneration, stamp.sceneRevision, extensionRevision, elementId, elementGeneration].join(':');
  return <InspectorForm key={key} model={resolvedModel} onApply={resolvedOnApply} onCancel={resolvedOnCancel} testID={testID} />;
}

function InspectorForm({ model, onApply, onCancel, testID = 'canvas-inspector' }: ResolvedCanvasInspectorProps) {
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(model.fields.map(({ key, value }) =>
    [key, typeof value === 'number' ? String(value) : value])));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(draft);
  const activeInput = useRef<{ readonly key: string; readonly input: ComponentRef<typeof TextInput> } | null>(null);
  const inputs = useRef(new Map<string, ComponentRef<typeof TextInput>>());
  const eventCounts = useRef(new Map<string, number>());
  const pending = useRef(false);
  const closed = useRef(false);

  const cancel = () => {
    if (closed.current) return;
    closed.current = true;
    pending.current = false;
    onCancel();
  };
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'background' || closed.current) return;
      pending.current = false;
      closed.current = true;
      onCancel();
    });
    return () => subscription.remove();
  }, [onCancel]);

  const update = (key: string, value: Draft[string]) => {
    if (closed.current) return;
    latest.current = { ...latest.current, [key]: value };
    setDraft(latest.current);
    setError('');
  };

  const submit = () => {
    if (closed.current || !model.editable) return;
    pending.current = false;
    const { changes, error } = collectChanges(model, latest.current);
    if (error || !changes || !Object.keys(changes).length) {
      setError(error ?? 'Change a property before applying.');
      setSubmitting(false);
      return;
    }
    let rejection: string | undefined;
    try { rejection = onApply(changes); } catch { rejection = 'Properties could not be applied.'; }
    if (rejection) {
      setError(rejection);
      setSubmitting(false);
    } else closed.current = true;
  };

  const apply = () => {
    if (closed.current || pending.current || submitting) return;
    setSubmitting(true);
    const focused = activeInput.current;
    if (!focused) submit();
    else {
      pending.current = true;
      focused.input.blur();
    }
  };

  const dirty = model.fields.some((field) => {
    const value = draft[field.key];
    return value !== (typeof field.value === 'number' ? String(field.value) : field.value);
  });
  const enabled = model.editable && !submitting;
  return <Modal visible animationType="none" presentationStyle="fullScreen" onRequestClose={cancel}>
    <KeyboardAvoidingView accessibilityViewIsModal behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.screen}>
      <Text style={styles.title} accessibilityRole="header" testID={`${testID}-title`}>{model.title}</Text>
      {!model.editable && <Text style={styles.error}>This element is locked.</Text>}
      <ScrollView testID={testID} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fields}>
        {model.fields.map((field) => {
          const { key, kind, label } = field;
          const fieldID = `${testID}-${key}`;
          const value = draft[key];
          return <View key={key} style={styles.field}>
            <Text style={styles.label}>{label}</Text>
            {kind === 'boolean' ? <Switch accessibilityLabel={label} testID={fieldID} value={value === true}
              disabled={!enabled} onValueChange={(next) => update(key, next)} />
              : kind === 'choice' ? <View style={styles.choices} accessibilityRole="radiogroup">
                {field.options.map((option, index) => <Pressable key={option.value} testID={`${fieldID}-${index}`}
                  accessibilityRole="radio" accessibilityState={{ checked: value === option.value, disabled: !enabled }}
                  onPress={() => update(key, option.value)} disabled={!enabled} style={[styles.choice, value === option.value && styles.checked]}>
                  <Text style={styles.label}>{option.label}</Text>
                </Pressable>)}
              </View>
                : <View style={styles.inputRow}>
                  {kind === 'color' && isCanvasInspectorValue(field, value) && typeof value === 'string'
                    && <View style={[styles.swatch, { backgroundColor: value }]} />}
                  <TextInput ref={(input) => {
                    if (input) inputs.current.set(key, input);
                    else inputs.current.delete(key);
                  }} accessibilityLabel={label} testID={fieldID} style={styles.input} value={String(value)} editable={enabled}
                    autoCapitalize="none" autoCorrect={kind === 'text'} keyboardType={kind === 'number' ? 'numeric' : 'default'}
                    maxLength={kind === 'text' ? field.maxLength : kind === 'color' ? 9 : 32}
                    onFocus={() => {
                      const input = inputs.current.get(key);
                      if (input) activeInput.current = { key, input };
                    }}
                    onChange={({ nativeEvent: { text, eventCount } }) => {
                      if (eventCount <= (eventCounts.current.get(key) ?? -1)) return;
                      eventCounts.current.set(key, eventCount);
                      update(key, text);
                    }}
                    onEndEditing={({ nativeEvent: { text } }) => {
                      update(key, text);
                      if (activeInput.current?.key !== key) return;
                      activeInput.current = null;
                      if (pending.current) submit();
                    }}
                    returnKeyType="done" submitBehavior="blurAndSubmit" />
                </View>}
          </View>;
        })}
      </ScrollView>
      {!!error && <Text accessibilityLiveRegion="polite" accessibilityRole="alert" testID={`${testID}-error`} style={styles.error}>{error}</Text>}
      <CanvasToolbar actions={actions.map((action) => ({ ...action, testID: `${testID}-${action.id}`,
        disabled: action.id === 'apply' && (!enabled || !dirty) }))} style={styles.actions}
        onAction={(id) => { if (id === 'apply') apply(); else cancel(); }} />
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingTop: 72, paddingHorizontal: 24, paddingBottom: 28, gap: 16, backgroundColor: '#eff5ff' },
  title: { fontSize: 23, fontWeight: '700', color: '#172337' },
  fields: { gap: 14, paddingBottom: 12 },
  field: { alignItems: 'flex-start', gap: 6 },
  label: { color: '#172337', fontSize: 16 },
  inputRow: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 9 },
  input: { flex: 1, minHeight: 44, color: '#172337', backgroundColor: '#fff', borderColor: '#8195b0', borderWidth: 1,
    borderRadius: 6, fontSize: 16, paddingHorizontal: 10 },
  swatch: { width: 30, height: 30, borderRadius: 4, borderWidth: 1, borderColor: '#8195b0' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderColor: '#8195b0', backgroundColor: '#fff', borderWidth: 1, borderRadius: 6, minHeight: 44,
    justifyContent: 'center', paddingHorizontal: 12 },
  checked: { borderColor: '#235caa', backgroundColor: '#c3ddff' },
  error: { color: '#8e2229', fontSize: 15 },
  actions: { justifyContent: 'flex-end' },
});
