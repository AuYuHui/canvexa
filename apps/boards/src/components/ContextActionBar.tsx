import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  applyTextSpanFormat, isJsonObject,
  type BooleanPathOperation, type BuiltinConnectorRoute, type CanvasEngine, type ElementRecord,
  type JsonObject, type SelectionArrangement, type TextSpan, type TextSpanStyle,
} from '@canvexa/core';
import type { CanvasFlipAxis, CanvasReorderOperation } from '@canvexa/react-native';
import {
  applyBatchStylePatch, applyPhotoStylePatch, BOARD_ELEMENT_TYPES, canBreakApartElement,
  changeShapeKindProps, getPhotoMaskShape, getPhotoStyle, getSharedSelectionStyle,
  hasCustomParametricProps, isBoardShapeKind, isBooleanEligibleElement, isPhotoElement,
  isTableElementProps,
  type BatchStylePatch, type BoardShapeGradient, type BoardShapeKind,
  type BoardTextAlign, type BoardTextVerticalAlign, type PhotoMaskShapeKind, type PhotoStylePatch,
  type TableElementProps,
} from '../elements';
import {
  BatchColorPopover, BatchTextPopover, ChangeShapePopover, ImageStylePopover,
} from './BatchAndMediaPopovers';
import { getElementRotationDegrees, resetSelectionRotation } from './BoardHelpers';
import { ColorPickerSheet } from './ColorPickerSheet';
import {
  ArrangePopover, ConnectorEndsPopover, ConnectorStrokePopover, ConnectorStylePopover,
  markerSymbol, resolveConnectorDashMode, resolveConnectorMarker, resolveShapeStrokeStyle,
} from './ConnectorArrangePopovers';
import {
  ShapeBorderPopover, ShapeFillPopover, StickyFillPopover, TextColorPopover,
  TextFormatPopover, TextSizePopover,
  type FormatPopoverKind,
} from './FormatPopovers';
import { MoreActionsPopover } from './MoreActionsPopover';
import {
  buildStylePatchForRecord, extractElementStyle, toggleListPrefix,
  type CopiedElementStyle,
} from './StyleClipboard';
import { TableLayoutPopover, TableStylePopover, TableTextPopover } from './TablePopovers';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ChevronIcon, DuplicateIcon, EyeIcon, MoreDotsIcon, TrashIcon } from './ui/icons';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

export interface ContextActionBarProps {
  readonly visible: boolean;
  readonly theme: BoardsTheme;
  readonly engine: CanvasEngine;
  readonly selectedIds: readonly string[];
  readonly croppingElementId?: string | null;
  readonly inlineSelection?: { readonly elementId: string; readonly start: number; readonly end: number } | null;
  readonly copiedStyle: CopiedElementStyle | null;
  readonly constrainProportions: boolean;
  readonly onCopyStyle: (style: CopiedElementStyle) => void;
  readonly onSaveInsertStyle: (style: CopiedElementStyle) => void;
  readonly onToggleConstrainProportions: (constrain: boolean) => void;
  readonly onToggleCrop?: (elementId: string | null) => void;
  readonly onReplaceImage?: (record: ElementRecord) => void;
  readonly onReplaceFile?: (record: ElementRecord) => void;
  readonly onResetOriginalSize?: (record: ElementRecord) => void;
  readonly onSelectPhotoMask?: (record: ElementRecord, maskKind: PhotoMaskShapeKind) => void;
  readonly onMakeEditable?: (record: ElementRecord) => void;
  readonly onBreakApart?: (record: ElementRecord) => void;
  readonly onResetShapeHandles?: (record: ElementRecord) => void;
  readonly onBooleanCombine?: (op: BooleanPathOperation) => void;
  readonly onEditTableCells?: (record: ElementRecord) => void;
  readonly onSelectIds?: (ids: readonly string[]) => void;
  readonly onOpenMedia?: (record: ElementRecord) => void;
  readonly onEditText: (record: ElementRecord) => void;
  readonly onAddConnectionLine?: () => void;
  readonly onArrange: (op: SelectionArrangement) => void;
  readonly onReorder: (op: CanvasReorderOperation) => void;
  readonly onFlip: (axis: CanvasFlipAxis) => void;
  readonly onGroup: () => void;
  readonly onUngroup: (groupId: string) => void;
  readonly onToggleLock: (locked: boolean) => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
  readonly onStatusMessage?: (message: string) => void;
}

function readProps(record: ElementRecord | undefined): JsonObject {
  return record && isJsonObject(record.props) ? record.props : {};
}

export function ContextActionBar({
  visible,
  theme,
  engine,
  selectedIds,
  croppingElementId = null,
  inlineSelection = null,
  copiedStyle,
  constrainProportions,
  onCopyStyle,
  onSaveInsertStyle,
  onToggleConstrainProportions,
  onToggleCrop,
  onReplaceImage,
  onReplaceFile,
  onResetOriginalSize,
  onSelectPhotoMask,
  onMakeEditable,
  onBreakApart,
  onResetShapeHandles,
  onBooleanCombine,
  onEditTableCells,
  onSelectIds,
  onOpenMedia,
  onEditText,
  onAddConnectionLine,
  onArrange,
  onReorder,
  onFlip,
  onGroup,
  onUngroup,
  onToggleLock,
  onDuplicate,
  onDelete,
  onStatusMessage,
}: ContextActionBarProps) {
  const selectionKey = selectedIds.join(',');
  type CustomColorTarget = 'shape-fill' | 'shape-border' | 'text-color' | 'connector-stroke' | 'table-header' | null;
  const [popoverState, setPopoverState] = useState<{
    readonly key: string;
    readonly kind: FormatPopoverKind;
  }>({ key: '', kind: null });
  const [customColorState, setCustomColorState] = useState<{
    readonly key: string;
    readonly target: CustomColorTarget;
  }>({ key: '', target: null });
  const popover: FormatPopoverKind = popoverState.key === selectionKey ? popoverState.kind : null;
  const setPopover = (kind: FormatPopoverKind) => setPopoverState({ key: selectionKey, kind });
  const customColorTarget: CustomColorTarget = customColorState.key === selectionKey ? customColorState.target : null;
  const openCustomColor = (target: CustomColorTarget) => {
    setPopover(null);
    setCustomColorState({ key: selectionKey, target });
  };

  const count = selectedIds.length;
  const selectedRecords: ElementRecord[] = [];
  for (const id of selectedIds) {
    const rec = engine.document.elements[id];
    if (rec) selectedRecords.push(rec);
  }
  const primary = count === 1 ? selectedRecords[0] : undefined;
  const props = readProps(primary);
  const shared = getSharedSelectionStyle(selectedRecords);
  const anyLocked = selectedRecords.some((rec) => rec.locked === true);

  const patchSingleProps = (label: string, patch: Record<string, unknown>, removeKeys?: readonly string[]) => {
    if (!primary) return;
    const next: Record<string, unknown> = { ...readProps(primary), ...patch };
    if (removeKeys) {
      for (const key of removeKeys) delete next[key];
    }
    engine.transaction(label, (tx) => {
      tx.setProps(primary.id, next as JsonObject);
    });
  };

  const applyBatchPatch = (label: string, patch: BatchStylePatch) => {
    if (selectedRecords.length === 0) return;
    engine.transaction(label, (tx) => {
      for (const rec of selectedRecords) {
        const nextProps = applyBatchStylePatch(rec, patch);
        if (nextProps) tx.setProps(rec.id, nextProps);
      }
    });
  };

  const applyPhotoPatch = (label: string, patch: PhotoStylePatch) => {
    if (!primary || !isPhotoElement(primary)) return;
    const result = applyPhotoStylePatch(primary, patch);
    if (!result) return;
    if (!result.convertedToRect) {
      engine.transaction(label, (tx) => {
        tx.setProps(primary.id, result.props);
      });
      return;
    }
    let nextId = '';
    engine.transaction(label, (tx) => {
      nextId = tx.create(result.type, {
        transform: primary.transform,
        order: primary.order,
        parentId: primary.parentId,
        locked: primary.locked,
        props: result.props,
      });
      tx.remove(primary.id);
    });
    if (nextId) onSelectIds?.([nextId]);
  };

  const patchConnectorStyle = (
    label: string,
    stylePatch: Record<string, unknown>,
    removeStyleKeys?: readonly string[],
    topPatch?: Record<string, unknown>,
  ) => {
    if (!primary || primary.type !== 'connector') return;
    const current = readProps(primary);
    const curStyle = isJsonObject(current.style) ? current.style : {};
    const nextStyle: Record<string, unknown> = { ...curStyle, ...stylePatch };
    if (removeStyleKeys) {
      for (const key of removeStyleKeys) delete nextStyle[key];
    }
    engine.transaction(label, (tx) => {
      tx.setProps(primary.id, { ...current, ...(topPatch ?? {}), style: nextStyle } as JsonObject);
    });
  };

  const handleToggleList = (mode: 'bullet' | 'number') => {
    if (!primary) return;
    const text = typeof props.text === 'string' ? props.text : '';
    patchSingleProps('Toggle list', { text: toggleListPrefix(text, mode) });
  };

  const handleCopyStyle = () => {
    const extracted = extractElementStyle(primary);
    if (extracted) onCopyStyle(extracted);
  };

  const handleSaveInsertStyle = () => {
    const extracted = extractElementStyle(primary);
    if (extracted) onSaveInsertStyle(extracted);
  };

  const handlePasteStyle = () => {
    if (!copiedStyle || selectedRecords.length === 0) return;
    let applied = 0;
    engine.transaction('Paste style', (tx) => {
      for (const rec of selectedRecords) {
        const nextProps = buildStylePatchForRecord(rec, copiedStyle);
        if (nextProps) {
          tx.setProps(rec.id, nextProps as JsonObject);
          applied += 1;
        }
      }
    });
    onStatusMessage?.(
      applied > 0
        ? (applied === 1 ? 'Style pasted' : `Style pasted to ${applied} items`)
        : 'Style not compatible with selection',
    );
  };

  const handleResetCrop = () => {
    if (!primary || !isPhotoElement(primary)) return;
    const info = getPhotoStyle(primary);
    if (!info?.crop) {
      onStatusMessage?.('Image has no active crop');
      return;
    }
    applyPhotoPatch('Reset image crop', { crop: null });
    onToggleCrop?.(null);
    onStatusMessage?.('Crop reset');
  };

  const isSticky = primary?.type === BOARD_ELEMENT_TYPES.sticky;
  const isShape = primary?.type === BOARD_ELEMENT_TYPES.shape;
  const isTextBox = primary?.type === BOARD_ELEMENT_TYPES.textbox;
  const isTable = primary?.type === BOARD_ELEMENT_TYPES.table && isTableElementProps(props);
  const tableProps: TableElementProps | null = isTable ? (props as TableElementProps) : null;
  const isConnector = primary?.type === 'connector';
  const isPhoto = isPhotoElement(primary);
  const isPen = primary?.type === 'pen';
  const isGroup = primary?.type === 'group';
  const isMedia = primary?.type === BOARD_ELEMENT_TYPES.linkCard
    || primary?.type === BOARD_ELEMENT_TYPES.fileCard
    || primary?.type === 'video'
    || primary?.type === 'audio';

  const photoStyle = isPhoto ? getPhotoStyle(primary) : null;
  const currentFill = typeof props.fill === 'string' ? props.fill : '#FCE272';
  const hasGradient = isJsonObject(props.gradientFill);
  const currentOpacity = typeof props.opacity === 'number' ? props.opacity : 1;
  const shapeStrokeStyle = resolveShapeStrokeStyle(props);
  const shapeStrokeWidth = typeof props.strokeWidth === 'number' ? props.strokeWidth : 2;
  const shapeStrokeColor = typeof props.strokeColor === 'string' && props.strokeColor ? props.strokeColor : '#007AFF';
  const shapeCornerRadius = typeof props.cornerRadius === 'number' ? props.cornerRadius : 14;
  const shapeKind: BoardShapeKind = isBoardShapeKind(props.kind) ? props.kind : 'rounded-rect';
  const showCornerRadius = shapeKind === 'rect' || shapeKind === 'rounded-rect';
  const shapeWidth = typeof props.width === 'number' ? props.width : 180;
  const shapeHeight = typeof props.height === 'number' ? props.height : 120;

  const textSize = typeof props.fontSize === 'number' ? props.fontSize : (isTextBox ? 20 : 16);
  const textFamily = typeof props.fontFamily === 'string' ? props.fontFamily : undefined;
  const textBold = typeof props.fontWeight === 'number' ? props.fontWeight >= 600 : false;
  const textItalic = props.italic === true;
  const textUnderline = props.underline === true;
  const textStrike = props.strikethrough === true;
  const textAlign: BoardTextAlign = props.align === 'center' || props.align === 'right' || props.align === 'justify' ? props.align : 'left';
  const textVAlign: BoardTextVerticalAlign = props.vAlign === 'middle' || props.vAlign === 'bottom'
    ? props.vAlign
    : (isShape ? 'middle' : 'top');
  const textIndent = typeof props.indentLevel === 'number' ? props.indentLevel : 0;
  const stickyAutoFit = props.autoFitText !== false;
  const textColor = typeof props.textColor === 'string' ? props.textColor : '#0F172A';
  const hasInlineSelection = Boolean(
    primary && inlineSelection && inlineSelection.elementId === primary.id
    && inlineSelection.start < inlineSelection.end,
  );

  const handleFormatInlineSpan = (stylePatch: Partial<TextSpanStyle>) => {
    if (!primary || !inlineSelection || inlineSelection.elementId !== primary.id) return;
    if (inlineSelection.start >= inlineSelection.end) return;
    const text = typeof props.text === 'string' ? props.text : '';
    const existing = Array.isArray(props.spans) ? (props.spans as unknown as readonly TextSpan[]) : undefined;
    const nextSpans = applyTextSpanFormat(
      text,
      existing,
      { start: inlineSelection.start, end: inlineSelection.end },
      stylePatch,
    );
    patchSingleProps('Format selection', { spans: nextSpans });
  };

  const commitTableProps = (label: string, next: TableElementProps) => {
    if (!primary) return;
    engine.transaction(label, (tx) => {
      tx.setProps(primary.id, next as JsonObject);
    });
  };

  const connectorRoute: BuiltinConnectorRoute =
    props.route === 'straight' || props.route === 'smoothstep' || props.route === 'bezier' ? props.route : 'bezier';
  const connectorStyleObj = isJsonObject(props.style) ? props.style : {};
  const connectorColor = typeof connectorStyleObj.color === 'string' ? connectorStyleObj.color : '#334155';
  const connectorWidth = typeof connectorStyleObj.width === 'number' ? connectorStyleObj.width : 3;
  const connectorDashMode = resolveConnectorDashMode(connectorStyleObj);
  const startMarker = resolveConnectorMarker(connectorStyleObj.startMarker, connectorStyleObj.arrowheads, 'start');
  const endMarker = resolveConnectorMarker(connectorStyleObj.endMarker, connectorStyleObj.arrowheads, 'end');

  const penStrokeObj = isJsonObject(props.stroke) ? props.stroke : {};
  const penColor = typeof penStrokeObj.color === 'string' ? penStrokeObj.color : '#1E293B';

  const shadowEnabled = isPhoto
    ? Boolean(photoStyle?.shadow)
    : (isSticky || primary?.type === BOARD_ELEMENT_TYPES.linkCard || primary?.type === BOARD_ELEMENT_TYPES.fileCard)
      ? props.shadow !== false
      : props.shadow === true;
  const primaryRotationDeg = getElementRotationDegrees(primary);
  const anyRotated = selectedRecords.some((rec) => !rec.locked && Math.abs(getElementRotationDegrees(rec)) >= 0.5);
  const canCopyStyle = Boolean(primary && (isSticky || isShape || isTextBox || isConnector));
  const showShadowToggle = Boolean(
    isSticky || isShape || isPhoto
    || primary?.type === BOARD_ELEMENT_TYPES.linkCard
    || primary?.type === BOARD_ELEMENT_TYPES.fileCard,
  );
  const editActionLabel = isConnector
    ? 'Edit Connector Label'
    : (isSticky || isShape || isTextBox)
      ? 'Edit Text Content'
      : undefined;

  const isLinkCard = primary?.type === BOARD_ELEMENT_TYPES.linkCard;
  const isFileCard = primary?.type === BOARD_ELEMENT_TYPES.fileCard;
  const primaryDescription = primary
    ? (isLinkCard
      ? (typeof props.altText === 'string' ? props.altText : '')
      : (typeof props.description === 'string' ? props.description : ''))
    : '';

  if (!visible || count === 0 || anyLocked) return null;

  const batchColorMode: 'fill' | 'sticky' | 'ink' = shared.allPen || isPen
    ? 'ink'
    : shared.allStickies
      ? 'sticky'
      : 'fill';
  const batchSwatchColor = shared.allPen
    ? (shared.commonStrokeColor ?? '#1E293B')
    : (shared.commonFill ?? (shared.allStickies ? '#FCE272' : '#007AFF'));

  const renderLeadingControls = () => {
    if (count >= 2) {
      return (
        <>
          <AnimatedPillButton
            onPress={() => setPopover('arrange')}
            accessibilityLabel="Arrange selection"
            testID="context-arrange-trigger"
            style={[styles.chipBtn, { backgroundColor: theme.accentSoft }]}
          >
            <Text style={[styles.chipLabel, { color: theme.accent }]}>Arrange ({count})</Text>
            <ChevronIcon direction="down" size={11} color={theme.accent} />
          </AnimatedPillButton>

          {shared.hasFill || shared.allPen ? (
            <AnimatedPillButton
              onPress={() => setPopover('batch-color')}
              accessibilityLabel="Batch color"
              testID="context-batch-color"
              style={styles.swatchTrigger}
            >
              <View style={[styles.swatchCircle, { backgroundColor: batchSwatchColor, borderColor: theme.cardBorder }]} />
              <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
            </AnimatedPillButton>
          ) : null}

          {shared.hasText ? (
            <AnimatedPillButton
              onPress={() => setPopover('batch-text')}
              accessibilityLabel="Batch text formatting"
              testID="context-batch-text"
              style={styles.chipBtn}
            >
              <Text style={[styles.aaLabel, { color: theme.textPrimary }]}>Aa</Text>
              <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
            </AnimatedPillButton>
          ) : null}
        </>
      );
    }

    if (isSticky) {
      return (
        <>
          <AnimatedPillButton onPress={() => setPopover('sticky-fill')} accessibilityLabel="Sticky fill color" testID="context-sticky-fill" style={styles.swatchTrigger}>
            <View style={[styles.swatchCircle, { backgroundColor: currentFill, borderColor: theme.cardBorder }]} />
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('text-format')} accessibilityLabel="Text formatting" testID="context-text-format" style={styles.chipBtn}>
            <Text style={[styles.aaLabel, { color: theme.textPrimary }]}>Aa</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isShape) {
      const noFill = !hasGradient && (currentFill === '' || currentFill === 'transparent');
      return (
        <>
          <AnimatedPillButton onPress={() => setPopover('shape-fill')} accessibilityLabel="Shape fill" testID="context-shape-fill" style={styles.swatchTrigger}>
            <View
              style={[
                styles.swatchCircle,
                {
                  backgroundColor: noFill ? 'transparent' : (hasGradient ? '#38BDF8' : currentFill),
                  borderColor: noFill ? theme.danger : theme.cardBorder,
                  borderWidth: noFill ? 1.8 : 1,
                },
              ]}
            >
              {noFill ? <View style={[styles.noFillSlash, { backgroundColor: theme.danger }]} /> : null}
            </View>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('shape-border')} accessibilityLabel="Shape border" testID="context-shape-border" style={styles.swatchTrigger}>
            <View
              style={[
                styles.borderSwatch,
                {
                  borderColor: shapeStrokeStyle === 'none' ? theme.textMuted : shapeStrokeColor,
                  borderStyle: shapeStrokeStyle === 'dashed' ? 'dashed' : shapeStrokeStyle === 'dotted' ? 'dotted' : 'solid',
                },
              ]}
            >
              {shapeStrokeStyle === 'none' ? <View style={[styles.noFillSlash, { backgroundColor: theme.danger }]} /> : null}
            </View>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('text-format')} accessibilityLabel="Shape text format" testID="context-text-format" style={styles.chipBtn}>
            <Text style={[styles.aaLabel, { color: theme.textPrimary }]}>Aa</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isTextBox) {
      return (
        <>
          <AnimatedPillButton onPress={() => setPopover('text-color')} accessibilityLabel="Text color" testID="context-text-color" style={styles.swatchTrigger}>
            <View style={[styles.swatchCircle, { backgroundColor: textColor, borderColor: theme.cardBorder }]} />
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('text-format')} accessibilityLabel="Text formatting" testID="context-text-format" style={styles.chipBtn}>
            <Text style={[styles.aaLabel, { color: theme.textPrimary }]}>Aa</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('text-size')} accessibilityLabel="Font size" testID="context-text-size" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>{textSize}</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isConnector) {
      const routeLabel = connectorRoute === 'straight' ? 'Straight' : connectorRoute === 'smoothstep' ? 'Elbow' : 'Curved';
      return (
        <>
          <AnimatedPillButton onPress={() => setPopover('connector-stroke')} accessibilityLabel="Line stroke" testID="context-connector-stroke" style={styles.swatchTrigger}>
            <View style={[styles.swatchCircle, { backgroundColor: connectorColor, borderColor: theme.cardBorder }]} />
            <Text style={[styles.miniValue, { color: theme.textSecondary }]}>{connectorWidth}pt</Text>
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('connector-ends')} accessibilityLabel="Line endpoints" testID="context-connector-ends" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>{markerSymbol(startMarker)}·{markerSymbol(endMarker)}</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('connector-style')} accessibilityLabel="Connection style" testID="context-connector-style" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>{routeLabel}</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isPhoto && primary) {
      const isCropping = croppingElementId === primary.id;
      const hasCrop = Boolean(photoStyle?.crop);
      return (
        <>
          {onOpenMedia ? (
            <AnimatedPillButton
              onPress={() => onOpenMedia(primary)}
              accessibilityLabel="Quick Look photo"
              testID="context-quick-look"
              style={styles.iconBtn}
            >
              <EyeIcon size={16} color={theme.accent} />
            </AnimatedPillButton>
          ) : null}
          {onReplaceImage ? (
            <AnimatedPillButton onPress={() => onReplaceImage(primary)} testID="context-image-replace" style={styles.chipBtn}>
              <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Replace</Text>
            </AnimatedPillButton>
          ) : null}
          <AnimatedPillButton
            active={isCropping}
            theme={theme}
            onPress={() => onToggleCrop?.(isCropping ? null : primary.id)}
            testID="context-crop-toggle"
            style={[styles.chipBtn, { backgroundColor: isCropping ? theme.accent : theme.accentSoft }]}
          >
            <Text style={[styles.chipLabel, { color: isCropping ? theme.textOnAccent : theme.accent }]}>
              {isCropping ? 'Done' : 'Crop'}
            </Text>
          </AnimatedPillButton>
          <AnimatedPillButton disabled={!hasCrop} onPress={handleResetCrop} testID="context-reset-crop" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Reset</Text>
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('image-style')} testID="context-image-style" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Style</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isPen) {
      return (
        <AnimatedPillButton onPress={() => setPopover('batch-color')} accessibilityLabel="Stroke color" testID="context-pen-color" style={styles.swatchTrigger}>
          <View style={[styles.swatchCircle, { backgroundColor: penColor, borderColor: theme.cardBorder }]} />
          <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
        </AnimatedPillButton>
      );
    }

    if (isMedia && primary) {
      const actionLabel = primary.type === 'video' || primary.type === 'audio' ? 'Play' : 'Quick Look';
      const isFileCard = primary.type === BOARD_ELEMENT_TYPES.fileCard;
      return (
        <>
          <AnimatedPillButton
            onPress={() => onOpenMedia?.(primary)}
            accessibilityLabel={actionLabel}
            testID="context-quick-look"
            style={[styles.chipBtn, { backgroundColor: theme.accentSoft }]}
          >
            <EyeIcon size={14} color={theme.accent} />
            <Text style={[styles.chipLabel, { color: theme.accent }]}>{actionLabel}</Text>
          </AnimatedPillButton>
          {isFileCard && onReplaceFile ? (
            <AnimatedPillButton
              onPress={() => onReplaceFile(primary)}
              testID="context-file-replace"
              style={styles.chipBtn}
            >
              <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Replace</Text>
            </AnimatedPillButton>
          ) : null}
        </>
      );
    }

    if (isTable && primary) {
      return (
        <>
          <AnimatedPillButton onPress={() => setPopover('table-layout')} testID="action-table-layout" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Layout</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('table-style')} testID="action-table-style" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Style</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
          <AnimatedPillButton onPress={() => setPopover('table-text')} testID="action-table-text" style={styles.chipBtn}>
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Text</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isGroup && primary) {
      return (
        <AnimatedPillButton onPress={() => onUngroup(primary.id)} style={[styles.chipBtn, { backgroundColor: theme.accentSoft }]}>
          <Text style={[styles.chipLabel, { color: theme.accent }]}>Ungroup</Text>
        </AnimatedPillButton>
      );
    }

    return null;
  };

  return (
    <>
      <View style={[glassPillStyle(theme), styles.pill]} testID="context-action-bar">
        {renderLeadingControls()}

        <View style={[styles.sep, { backgroundColor: theme.divider }]} />

        <AnimatedPillButton onPress={onDuplicate} accessibilityLabel="Duplicate selection" testID="context-duplicate" style={styles.iconBtn}>
          <DuplicateIcon size={15} color={theme.textPrimary} />
        </AnimatedPillButton>
        <AnimatedPillButton onPress={onDelete} accessibilityLabel="Delete selection" testID="context-delete" style={styles.iconBtn}>
          <TrashIcon size={15} color={theme.danger} />
        </AnimatedPillButton>
        <AnimatedPillButton onPress={() => setPopover('more')} accessibilityLabel="More actions" testID="context-more" style={styles.iconBtn}>
          <MoreDotsIcon size={16} color={theme.textPrimary} />
        </AnimatedPillButton>
      </View>

      <StickyFillPopover
        visible={popover === 'sticky-fill'}
        onClose={() => setPopover(null)}
        theme={theme}
        currentFill={currentFill}
        onSelectColor={(fill, textCol) => patchSingleProps('Sticky color', { fill, textColor: textCol })}
      />
      <ShapeFillPopover
        visible={popover === 'shape-fill'}
        onClose={() => setPopover(null)}
        theme={theme}
        currentFill={currentFill}
        hasGradient={hasGradient}
        currentOpacity={currentOpacity}
        shapeWidth={shapeWidth}
        shapeHeight={shapeHeight}
        onSelectFill={(fill, textCol) => patchSingleProps('Shape fill', { fill, textColor: textCol }, ['gradientFill'])}
        onToggleGradient={(gradient: BoardShapeGradient | null) => (
          gradient
            ? patchSingleProps('Shape gradient', { gradientFill: gradient, textColor: '#FFFFFF' })
            : patchSingleProps('Remove shape gradient', {}, ['gradientFill'])
        )}
        onChangeOpacity={(opacity) => patchSingleProps('Shape opacity', { opacity })}
        onOpenCustomColor={() => openCustomColor('shape-fill')}
      />
      <ShapeBorderPopover
        visible={popover === 'shape-border'}
        onClose={() => setPopover(null)}
        theme={theme}
        strokeStyle={shapeStrokeStyle}
        strokeWidth={shapeStrokeWidth}
        strokeColor={shapeStrokeColor}
        cornerRadius={shapeCornerRadius}
        showCornerRadius={showCornerRadius}
        shadow={shadowEnabled}
        onChangeStrokeStyle={(strokeStyle) => {
          const patch: Record<string, unknown> = { strokeStyle };
          if (strokeStyle !== 'none' && shapeStrokeWidth <= 0) patch.strokeWidth = 2;
          patchSingleProps('Shape border style', patch, ['strokeDash']);
        }}
        onChangeStrokeWidth={(strokeWidth) => patchSingleProps('Shape border width', { strokeWidth })}
        onChangeStrokeColor={(strokeColor) => patchSingleProps('Shape border color', { strokeColor })}
        onChangeCornerRadius={(cornerRadius) => patchSingleProps('Shape corner radius', { cornerRadius })}
        onToggleShadow={(shadow) => patchSingleProps('Shape shadow', { shadow })}
        onOpenCustomColor={() => openCustomColor('shape-border')}
      />
      <ChangeShapePopover
        visible={popover === 'change-shape'}
        onClose={() => setPopover(null)}
        theme={theme}
        currentKind={shapeKind}
        onSelectKind={(nextKind) => {
          if (!primary || !isShape) return;
          const nextProps = changeShapeKindProps(readProps(primary), nextKind);
          engine.transaction('Change shape', (tx) => {
            tx.setProps(primary.id, nextProps);
          });
          onStatusMessage?.('Changed shape');
        }}
      />
      <TextFormatPopover
        visible={popover === 'text-format'}
        onClose={() => setPopover(null)}
        theme={theme}
        fontSize={textSize}
        fontFamily={textFamily}
        bold={textBold}
        italic={textItalic}
        underline={textUnderline}
        strikethrough={textStrike}
        align={textAlign}
        vAlign={textVAlign}
        indentLevel={textIndent}
        autoFitText={stickyAutoFit}
        showAutoFit={Boolean(isSticky)}
        textColor={textColor}
        showTextColor={Boolean(isShape || isTextBox)}
        hasInlineSelection={hasInlineSelection}
        onPatchText={(patch, removeKeys) => patchSingleProps('Text format', patch, removeKeys)}
        onFormatInlineSpan={handleFormatInlineSpan}
        onToggleList={handleToggleList}
        onOpenFullEditor={() => { if (primary) onEditText(primary); }}
      />
      <TextColorPopover
        visible={popover === 'text-color'}
        onClose={() => setPopover(null)}
        theme={theme}
        currentColor={textColor}
        onSelectColor={(col) => patchSingleProps('Text color', { textColor: col })}
        onOpenCustomColor={() => openCustomColor('text-color')}
      />
      <TextSizePopover
        visible={popover === 'text-size'}
        onClose={() => setPopover(null)}
        theme={theme}
        fontSize={textSize}
        onSelectSize={(fontSize) => patchSingleProps('Text size', { fontSize })}
      />
      <ConnectorStrokePopover
        visible={popover === 'connector-stroke'}
        onClose={() => setPopover(null)}
        theme={theme}
        dashMode={connectorDashMode}
        width={connectorWidth}
        color={connectorColor}
        onChangeDash={(dash) => (
          dash ? patchConnectorStyle('Connector dash', { dash }) : patchConnectorStyle('Connector solid', {}, ['dash'])
        )}
        onChangeWidth={(width) => patchConnectorStyle('Connector width', { width })}
        onChangeColor={(color) => patchConnectorStyle('Connector color', { color })}
        onOpenCustomColor={() => openCustomColor('connector-stroke')}
      />
      <ConnectorEndsPopover
        visible={popover === 'connector-ends'}
        onClose={() => setPopover(null)}
        theme={theme}
        startMarker={startMarker}
        endMarker={endMarker}
        onChangeStart={(marker) => patchConnectorStyle('Connector start marker', { startMarker: marker })}
        onChangeEnd={(marker) => patchConnectorStyle('Connector end marker', { endMarker: marker })}
      />
      <ConnectorStylePopover
        visible={popover === 'connector-style'}
        onClose={() => setPopover(null)}
        theme={theme}
        route={connectorRoute}
        onSelectRoute={(route) => patchSingleProps('Connector style', { route })}
        onEditLabel={() => { if (primary) onEditText(primary); }}
      />
      <ImageStylePopover
        visible={popover === 'image-style'}
        onClose={() => setPopover(null)}
        theme={theme}
        cornerRadius={photoStyle?.cornerRadius ?? 0}
        shadow={photoStyle?.shadow ?? false}
        opacity={photoStyle?.opacity ?? 1}
        currentMask={primary ? getPhotoMaskShape(primary) : 'none'}
        onSelectMask={primary && onSelectPhotoMask ? (maskKind) => onSelectPhotoMask(primary, maskKind) : undefined}
        onChangeCornerRadius={(cornerRadius) => applyPhotoPatch('Image corner radius', { cornerRadius })}
        onToggleShadow={(shadow) => applyPhotoPatch('Image shadow', { shadow })}
        onChangeOpacity={(opacity) => applyPhotoPatch('Image opacity', { opacity })}
      />
      <BatchColorPopover
        visible={popover === 'batch-color'}
        onClose={() => setPopover(null)}
        theme={theme}
        mode={batchColorMode}
        currentColor={isPen ? penColor : batchSwatchColor}
        onSelectColor={(color, textCol) => applyBatchPatch(
          batchColorMode === 'ink' ? 'Recolor strokes' : 'Batch color',
          batchColorMode === 'ink'
            ? { strokeColor: color }
            : { fill: color, ...(textCol ? { textColor: textCol } : {}) },
        )}
      />
      <BatchTextPopover
        visible={popover === 'batch-text'}
        onClose={() => setPopover(null)}
        theme={theme}
        onAdjustSize={(fontSizeDelta) => applyBatchPatch('Batch text size', { fontSizeDelta })}
        onToggleBold={() => applyBatchPatch('Batch bold', { fontWeight: (shared.commonFontWeight ?? 400) >= 600 ? 400 : 700 })}
        onToggleItalic={() => applyBatchPatch('Batch italic', { italic: !shared.commonItalic })}
        onToggleUnderline={() => applyBatchPatch('Batch underline', { underline: !shared.commonUnderline })}
        onAlign={(align) => applyBatchPatch('Batch align', { align })}
        onSelectTextColor={(col) => applyBatchPatch('Batch text color', { textColor: col })}
      />
      <ArrangePopover
        visible={popover === 'arrange'}
        onClose={() => setPopover(null)}
        theme={theme}
        count={count}
        isSingleGroup={Boolean(isGroup)}
        canBooleanCombine={count >= 2 && selectedRecords.filter((rec) => !rec.locked && isBooleanEligibleElement(rec)).length >= 2}
        onArrange={onArrange}
        onGroup={onGroup}
        onUngroup={isGroup && primary ? () => onUngroup(primary.id) : undefined}
        onAddConnectionLine={onAddConnectionLine}
        onBooleanCombine={onBooleanCombine}
      />
      <MoreActionsPopover
        visible={popover === 'more'}
        onClose={() => setPopover(null)}
        theme={theme}
        canCopyStyle={canCopyStyle}
        hasCopiedStyle={copiedStyle !== null}
        canSaveInsertStyle={canCopyStyle}
        showShadowToggle={showShadowToggle}
        shadowEnabled={shadowEnabled}
        constrainProportions={constrainProportions}
        anyLocked={anyLocked}
        editActionLabel={editActionLabel}
        showChangeShape={Boolean(isShape)}
        showMakeEditable={Boolean(primary && !primary.locked && isBooleanEligibleElement(primary))}
        showBreakApart={Boolean(primary && !primary.locked && canBreakApartElement(primary))}
        showResetShapeHandles={Boolean(primary && !primary.locked && hasCustomParametricProps(primary))}
        showOriginalSize={Boolean(isPhoto && primary && onResetOriginalSize)}
        showResetRotation={anyRotated}
        rotationDegrees={primaryRotationDeg}
        description={primary ? primaryDescription : undefined}
        onCopyStyle={handleCopyStyle}
        onPasteStyle={handlePasteStyle}
        onSaveInsertStyle={handleSaveInsertStyle}
        onReorder={onReorder}
        onToggleShadow={(nextShadow) => {
          if (isPhoto) applyPhotoPatch('Image shadow', { shadow: nextShadow });
          else if (isSticky || isShape || isLinkCard || isFileCard) patchSingleProps('Toggle shadow', { shadow: nextShadow });
        }}
        onToggleConstrainProportions={onToggleConstrainProportions}
        onFlip={onFlip}
        onResetOriginalSize={primary && onResetOriginalSize ? () => onResetOriginalSize(primary) : undefined}
        onResetShapeHandles={primary && onResetShapeHandles ? () => onResetShapeHandles(primary) : undefined}
        onMakeEditable={primary && onMakeEditable ? () => onMakeEditable(primary) : undefined}
        onBreakApart={primary && onBreakApart ? () => onBreakApart(primary) : undefined}
        onResetRotation={() => {
          if (resetSelectionRotation(engine, selectedIds)) {
            onStatusMessage?.('Reset rotation to 0°');
          }
        }}
        onToggleLock={onToggleLock}
        onEditAction={primary ? () => onEditText(primary) : undefined}
        onChangeShape={isShape ? () => setPopover('change-shape') : undefined}
        onChangeDescription={primary ? (nextDesc) => (
          isLinkCard
            ? patchSingleProps('Update description', { altText: nextDesc })
            : isPhoto
              ? applyPhotoPatch('Update description', { description: nextDesc })
              : patchSingleProps('Update description', { description: nextDesc })
        ) : undefined}
      />
      {tableProps && primary ? (
        <>
          <TableLayoutPopover
            visible={popover === 'table-layout'}
            onClose={() => setPopover(null)}
            theme={theme}
            table={tableProps}
            onCommit={commitTableProps}
          />
          <TableStylePopover
            visible={popover === 'table-style'}
            onClose={() => setPopover(null)}
            theme={theme}
            table={tableProps}
            onCommit={commitTableProps}
            onOpenCustomHeaderColor={() => openCustomColor('table-header')}
          />
          <TableTextPopover
            visible={popover === 'table-text'}
            onClose={() => setPopover(null)}
            theme={theme}
            table={tableProps}
            onCommit={commitTableProps}
            onOpenCellEditor={() => onEditTableCells?.(primary)}
          />
        </>
      ) : null}
      <ColorPickerSheet
        visible={customColorTarget !== null}
        onClose={() => openCustomColor(null)}
        theme={theme}
        title={
          customColorTarget === 'shape-border' ? 'Border Color'
            : customColorTarget === 'text-color' ? 'Text Color'
              : customColorTarget === 'connector-stroke' ? 'Line Color'
                : customColorTarget === 'table-header' ? 'Header Color'
                  : 'Fill Color'
        }
        color={
          customColorTarget === 'shape-border' ? shapeStrokeColor
            : customColorTarget === 'text-color' ? textColor
              : customColorTarget === 'connector-stroke' ? connectorColor
                : customColorTarget === 'table-header' ? (tableProps?.headerColor ?? '#E0ECFF')
                  : currentFill
        }
        showOpacity={customColorTarget === 'shape-fill'}
        opacity={currentOpacity}
        onChangeOpacity={(opacity) => patchSingleProps('Shape opacity', { opacity })}
        onChangeColor={(hex) => {
          if (customColorTarget === 'shape-fill') {
            patchSingleProps('Shape fill color', { fill: hex }, ['gradientFill']);
          } else if (customColorTarget === 'shape-border') {
            patchSingleProps('Shape border color', { strokeColor: hex });
          } else if (customColorTarget === 'text-color') {
            if (hasInlineSelection) handleFormatInlineSpan({ color: hex });
            else patchSingleProps('Text color', { textColor: hex });
          } else if (customColorTarget === 'connector-stroke') {
            patchConnectorStyle('Connector color', { color: hex });
          } else if (customColorTarget === 'table-header' && tableProps) {
            commitTableProps('Table header color', { ...tableProps, headerColor: hex });
          }
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', height: 36, paddingHorizontal: 5, gap: 2 },
  swatchTrigger: { flexDirection: 'row', alignItems: 'center', height: 28, paddingHorizontal: 5, gap: 3 },
  swatchCircle: { width: 20, height: 20, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  borderSwatch: { width: 18, height: 18, borderRadius: 5, borderWidth: 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  noFillSlash: { width: 22, height: 1.8, transform: [{ rotate: '-45deg' }] },
  chipBtn: { flexDirection: 'row', alignItems: 'center', height: 28, paddingHorizontal: 7, gap: 3 },
  aaLabel: { fontSize: 14, fontWeight: '700', letterSpacing: -0.3 },
  chipLabel: { fontSize: 12, fontWeight: '600' },
  miniValue: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  iconBtn: { width: 28, height: 28 },
  sep: { width: 1, height: 16, marginHorizontal: 2 },
});
