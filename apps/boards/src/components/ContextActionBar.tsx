import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  isJsonObject,
  type BuiltinConnectorRoute, type CanvasEngine, type ElementRecord, type JsonObject,
  type SelectionArrangement,
} from '@canvexa/core';
import type { CanvasFlipAxis, CanvasReorderOperation } from '@canvexa/react-native';
import {
  BOARD_ELEMENT_TYPES,
  type BoardShapeGradient, type BoardStrokeStyle, type BoardTextAlign, type BoardTextVerticalAlign,
} from '../elements';
import {
  ArrangePopover, ConnectorEndsPopover, ConnectorStrokePopover, ConnectorStylePopover,
  type BoardConnectorMarker,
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
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { ChevronIcon, DuplicateIcon, MoreDotsIcon, TrashIcon } from './ui/icons';
import { glassPillStyle, type BoardsTheme } from './ui/theme';

export interface ContextActionBarProps {
  readonly visible: boolean;
  readonly theme: BoardsTheme;
  readonly engine: CanvasEngine;
  readonly selectedIds: readonly string[];
  readonly croppingElementId?: string | null;
  readonly copiedStyle: CopiedElementStyle | null;
  readonly constrainProportions: boolean;
  readonly onCopyStyle: (style: CopiedElementStyle) => void;
  readonly onSaveInsertStyle: (style: CopiedElementStyle) => void;
  readonly onToggleConstrainProportions: (constrain: boolean) => void;
  readonly onToggleCrop?: (elementId: string | null) => void;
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

function resolveConnectorMarker(
  explicit: unknown,
  legacyArrowheads: unknown,
  side: 'start' | 'end',
): BoardConnectorMarker {
  if (
    explicit === 'none'
    || explicit === 'arrow'
    || explicit === 'open-arrow'
    || explicit === 'barbed-arrow'
    || explicit === 'dot'
    || explicit === 'open-dot'
    || explicit === 'bar'
  ) {
    return explicit;
  }
  if (legacyArrowheads === 'both') return 'arrow';
  if (side === 'start' && legacyArrowheads === 'source') return 'arrow';
  if (side === 'end' && legacyArrowheads === 'target') return 'arrow';
  return 'none';
}

function resolveShapeStrokeStyle(props: JsonObject): BoardStrokeStyle {
  if (
    props.strokeStyle === 'none'
    || props.strokeStyle === 'solid'
    || props.strokeStyle === 'dotted'
    || props.strokeStyle === 'dashed'
  ) {
    return props.strokeStyle;
  }
  if (typeof props.strokeWidth === 'number' && props.strokeWidth <= 0) return 'none';
  if (Array.isArray(props.strokeDash) && props.strokeDash.length > 0) {
    const first = typeof props.strokeDash[0] === 'number' ? props.strokeDash[0] : 8;
    return first <= 3 ? 'dotted' : 'dashed';
  }
  return 'solid';
}

function resolveConnectorDashMode(styleObj: JsonObject): 'solid' | 'dotted' | 'dashed' {
  if (!Array.isArray(styleObj.dash) || styleObj.dash.length === 0) return 'solid';
  const first = typeof styleObj.dash[0] === 'number' ? styleObj.dash[0] : 8;
  return first <= 3 ? 'dotted' : 'dashed';
}

function markerSymbol(marker: BoardConnectorMarker): string {
  switch (marker) {
    case 'arrow': return '▶';
    case 'open-arrow': return '›';
    case 'barbed-arrow': return '➤';
    case 'dot': return '●';
    case 'open-dot': return '○';
    case 'bar': return '|';
    default: return '—';
  }
}

export function ContextActionBar({
  visible,
  theme,
  engine,
  selectedIds,
  croppingElementId = null,
  copiedStyle,
  constrainProportions,
  onCopyStyle,
  onSaveInsertStyle,
  onToggleConstrainProportions,
  onToggleCrop,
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
  const [popoverState, setPopoverState] = useState<{
    readonly key: string;
    readonly kind: FormatPopoverKind;
  }>({ key: '', kind: null });
  const popover: FormatPopoverKind = popoverState.key === selectionKey ? popoverState.kind : null;
  const setPopover = (kind: FormatPopoverKind) => setPopoverState({ key: selectionKey, kind });

  const count = selectedIds.length;
  const primary = count === 1 ? engine.document.elements[selectedIds[0]] : undefined;
  const props = readProps(primary);
  const anyLocked = selectedIds.some((id) => engine.document.elements[id]?.locked === true);

  const patchSingleProps = (
    label: string,
    patch: Record<string, unknown>,
    removeKeys?: readonly string[],
  ) => {
    if (!primary) return;
    const next: Record<string, unknown> = { ...readProps(primary), ...patch };
    if (removeKeys) {
      for (const key of removeKeys) {
        delete next[key];
      }
    }
    engine.transaction(label, (tx) => {
      tx.setProps(primary.id, next as JsonObject);
    });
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
      for (const key of removeStyleKeys) {
        delete nextStyle[key];
      }
    }
    engine.transaction(label, (tx) => {
      tx.setProps(primary.id, { ...current, ...(topPatch ?? {}), style: nextStyle } as JsonObject);
    });
  };

  const handleToggleList = (mode: 'bullet' | 'number') => {
    if (!primary) return;
    const text = typeof props.text === 'string' ? props.text : '';
    const updated = toggleListPrefix(text, mode);
    patchSingleProps('Toggle list', { text: updated });
  };

  const handleCopyStyle = () => {
    const extracted = extractElementStyle(primary);
    if (!extracted) return;
    onCopyStyle(extracted);
  };

  const handleSaveInsertStyle = () => {
    const extracted = extractElementStyle(primary);
    if (!extracted) return;
    onSaveInsertStyle(extracted);
  };

  const handlePasteStyle = () => {
    if (!copiedStyle || selectedIds.length === 0) return;
    let applied = 0;
    engine.transaction('Paste style', (tx) => {
      for (const id of selectedIds) {
        const rec = engine.document.elements[id];
        if (!rec) continue;
        const nextProps = buildStylePatchForRecord(rec, copiedStyle);
        if (nextProps) {
          tx.setProps(id, nextProps as JsonObject);
          applied += 1;
        }
      }
    });
    if (applied > 0) {
      onStatusMessage?.(applied === 1 ? 'Style pasted' : `Style pasted to ${applied} items`);
    } else {
      onStatusMessage?.('Style not compatible with selection');
    }
  };

  const handleResetCrop = () => {
    if (!primary || primary.type !== 'image') return;
    const current = readProps(primary);
    if (current.crop === undefined) {
      onStatusMessage?.('Image has no active crop');
      return;
    }
    const next: Record<string, unknown> = { ...current };
    delete next.crop;
    engine.transaction('Reset image crop', (tx) => {
      tx.setProps(primary.id, next as JsonObject);
    });
    onToggleCrop?.(null);
    onStatusMessage?.('Crop reset');
  };

  const handleToggleShadow = (nextShadow: boolean) => {
    if (!primary) return;
    if (primary.type === BOARD_ELEMENT_TYPES.sticky || primary.type === BOARD_ELEMENT_TYPES.shape) {
      patchSingleProps('Toggle shadow', { shadow: nextShadow });
    }
  };

  const isSticky = primary?.type === BOARD_ELEMENT_TYPES.sticky;
  const isShape = primary?.type === BOARD_ELEMENT_TYPES.shape;
  const isTextBox = primary?.type === BOARD_ELEMENT_TYPES.textbox;
  const isConnector = primary?.type === 'connector';
  const isImage = primary?.type === 'image';
  const isGroup = primary?.type === 'group';
  const isMedia = primary?.type === BOARD_ELEMENT_TYPES.linkCard
    || primary?.type === BOARD_ELEMENT_TYPES.fileCard
    || primary?.type === 'video'
    || primary?.type === 'audio';

  const currentFill = typeof props.fill === 'string' ? props.fill : '#FCE272';
  const hasGradient = isJsonObject(props.gradientFill);
  const currentOpacity = typeof props.opacity === 'number' ? props.opacity : 1;
  const shapeStrokeStyle = resolveShapeStrokeStyle(props);
  const shapeStrokeWidth = typeof props.strokeWidth === 'number' ? props.strokeWidth : 2;
  const shapeStrokeColor = typeof props.strokeColor === 'string' && props.strokeColor ? props.strokeColor : '#007AFF';
  const shapeCornerRadius = typeof props.cornerRadius === 'number' ? props.cornerRadius : 14;
  const shapeKind = typeof props.kind === 'string' ? props.kind : 'rounded-rect';
  const showCornerRadius = shapeKind === 'rect' || shapeKind === 'rounded-rect';
  const shapeWidth = typeof props.width === 'number' ? props.width : 180;
  const shapeHeight = typeof props.height === 'number' ? props.height : 120;

  const textSize = typeof props.fontSize === 'number' ? props.fontSize : (isTextBox ? 20 : 16);
  const textFamily = typeof props.fontFamily === 'string' ? props.fontFamily : undefined;
  const textBold = typeof props.fontWeight === 'number' ? props.fontWeight >= 600 : false;
  const textItalic = props.italic === true;
  const textUnderline = props.underline === true;
  const textStrike = props.strikethrough === true;
  const textAlign: BoardTextAlign = props.align === 'center' || props.align === 'right' ? props.align : 'left';
  const textVAlign: BoardTextVerticalAlign = props.vAlign === 'middle' || props.vAlign === 'bottom'
    ? props.vAlign
    : (isShape ? 'middle' : 'top');
  const textColor = typeof props.textColor === 'string' ? props.textColor : '#0F172A';

  const connectorRoute: BuiltinConnectorRoute =
    props.route === 'straight' || props.route === 'smoothstep' || props.route === 'bezier'
      ? props.route
      : 'bezier';
  const connectorStyleObj = isJsonObject(props.style) ? props.style : {};
  const connectorColor = typeof connectorStyleObj.color === 'string' ? connectorStyleObj.color : '#334155';
  const connectorWidth = typeof connectorStyleObj.width === 'number' ? connectorStyleObj.width : 3;
  const connectorDashMode = resolveConnectorDashMode(connectorStyleObj);
  const startMarker = resolveConnectorMarker(connectorStyleObj.startMarker, connectorStyleObj.arrowheads, 'start');
  const endMarker = resolveConnectorMarker(connectorStyleObj.endMarker, connectorStyleObj.arrowheads, 'end');

  const shadowEnabled = isSticky ? props.shadow !== false : props.shadow === true;
  const canCopyStyle = Boolean(primary && (isSticky || isShape || isTextBox || isConnector));
  const showShadowToggle = Boolean(isSticky || isShape);
  const editActionLabel = isConnector
    ? 'Edit Connector Label'
    : (isSticky || isShape || isTextBox)
      ? 'Edit Text Content'
      : undefined;

  if (!visible || count === 0) return null;

  const renderLeadingControls = () => {
    if (count >= 2) {
      return (
        <AnimatedPillButton
          onPress={() => setPopover('arrange')}
          accessibilityLabel="Arrange selection"
          testID="context-arrange-trigger"
          style={[styles.chipBtn, { backgroundColor: theme.accentSoft }]}
        >
          <Text style={[styles.chipLabel, { color: theme.accent }]}>Arrange ({count})</Text>
          <ChevronIcon direction="down" size={11} color={theme.accent} />
        </AnimatedPillButton>
      );
    }

    if (isSticky) {
      return (
        <>
          <AnimatedPillButton
            onPress={() => setPopover('sticky-fill')}
            accessibilityLabel="Sticky fill color"
            testID="context-sticky-fill"
            style={styles.swatchTrigger}
          >
            <View style={[styles.swatchCircle, { backgroundColor: currentFill, borderColor: theme.cardBorder }]} />
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => setPopover('text-format')}
            accessibilityLabel="Text formatting"
            testID="context-text-format"
            style={styles.chipBtn}
          >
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
          <AnimatedPillButton
            onPress={() => setPopover('shape-fill')}
            accessibilityLabel="Shape fill"
            testID="context-shape-fill"
            style={styles.swatchTrigger}
          >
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

          <AnimatedPillButton
            onPress={() => setPopover('shape-border')}
            accessibilityLabel="Shape border"
            testID="context-shape-border"
            style={styles.swatchTrigger}
          >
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

          <AnimatedPillButton
            onPress={() => setPopover('text-format')}
            accessibilityLabel="Shape text format"
            testID="context-text-format"
            style={styles.chipBtn}
          >
            <Text style={[styles.aaLabel, { color: theme.textPrimary }]}>Aa</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isTextBox) {
      return (
        <>
          <AnimatedPillButton
            onPress={() => setPopover('text-color')}
            accessibilityLabel="Text color"
            testID="context-text-color"
            style={styles.swatchTrigger}
          >
            <View style={[styles.swatchCircle, { backgroundColor: textColor, borderColor: theme.cardBorder }]} />
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => setPopover('text-format')}
            accessibilityLabel="Text formatting"
            testID="context-text-format"
            style={styles.chipBtn}
          >
            <Text style={[styles.aaLabel, { color: theme.textPrimary }]}>Aa</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => setPopover('text-size')}
            accessibilityLabel="Font size"
            testID="context-text-size"
            style={styles.chipBtn}
          >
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
          <AnimatedPillButton
            onPress={() => setPopover('connector-stroke')}
            accessibilityLabel="Line stroke"
            testID="context-connector-stroke"
            style={styles.swatchTrigger}
          >
            <View style={[styles.swatchCircle, { backgroundColor: connectorColor, borderColor: theme.cardBorder }]} />
            <Text style={[styles.miniValue, { color: theme.textSecondary }]}>{connectorWidth}pt</Text>
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => setPopover('connector-ends')}
            accessibilityLabel="Line endpoints"
            testID="context-connector-ends"
            style={styles.chipBtn}
          >
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>
              {markerSymbol(startMarker)}·{markerSymbol(endMarker)}
            </Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>

          <AnimatedPillButton
            onPress={() => setPopover('connector-style')}
            accessibilityLabel="Connection style"
            testID="context-connector-style"
            style={styles.chipBtn}
          >
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>{routeLabel}</Text>
            <ChevronIcon direction="down" size={10} color={theme.textSecondary} />
          </AnimatedPillButton>
        </>
      );
    }

    if (isImage && primary) {
      const isCropping = croppingElementId === primary.id;
      const hasCrop = props.crop !== undefined;
      return (
        <>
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

          <AnimatedPillButton
            disabled={!hasCrop}
            onPress={handleResetCrop}
            testID="context-reset-crop"
            style={styles.chipBtn}
          >
            <Text style={[styles.chipLabel, { color: theme.textPrimary }]}>Reset</Text>
          </AnimatedPillButton>
        </>
      );
    }

    if (isMedia && primary) {
      const actionLabel = primary.type === 'video' || primary.type === 'audio' ? 'Play' : 'Open';
      return (
        <AnimatedPillButton
          onPress={() => onOpenMedia?.(primary)}
          testID="context-open-media"
          style={[styles.chipBtn, { backgroundColor: theme.accentSoft }]}
        >
          <Text style={[styles.chipLabel, { color: theme.accent }]}>{actionLabel}</Text>
        </AnimatedPillButton>
      );
    }

    if (isGroup && primary) {
      return (
        <AnimatedPillButton
          onPress={() => onUngroup(primary.id)}
          style={[styles.chipBtn, { backgroundColor: theme.accentSoft }]}
        >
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

        <AnimatedPillButton
          onPress={onDuplicate}
          accessibilityLabel="Duplicate selection"
          testID="context-duplicate"
          style={styles.iconBtn}
        >
          <DuplicateIcon size={15} color={theme.textPrimary} />
        </AnimatedPillButton>

        <AnimatedPillButton
          onPress={onDelete}
          accessibilityLabel="Delete selection"
          testID="context-delete"
          style={styles.iconBtn}
        >
          <TrashIcon size={15} color={theme.danger} />
        </AnimatedPillButton>

        <AnimatedPillButton
          onPress={() => setPopover('more')}
          accessibilityLabel="More actions"
          testID="context-more"
          style={styles.iconBtn}
        >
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
        textColor={textColor}
        showTextColor={Boolean(isShape || isTextBox)}
        onPatchText={(patch, removeKeys) => patchSingleProps('Text format', patch, removeKeys)}
        onToggleList={handleToggleList}
        onOpenFullEditor={() => { if (primary) onEditText(primary); }}
      />

      <TextColorPopover
        visible={popover === 'text-color'}
        onClose={() => setPopover(null)}
        theme={theme}
        currentColor={textColor}
        onSelectColor={(col) => patchSingleProps('Text color', { textColor: col })}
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
          dash
            ? patchConnectorStyle('Connector dash', { dash })
            : patchConnectorStyle('Connector solid', {}, ['dash'])
        )}
        onChangeWidth={(width) => patchConnectorStyle('Connector width', { width })}
        onChangeColor={(color) => patchConnectorStyle('Connector color', { color })}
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

      <ArrangePopover
        visible={popover === 'arrange'}
        onClose={() => setPopover(null)}
        theme={theme}
        count={count}
        isSingleGroup={Boolean(isGroup)}
        onArrange={onArrange}
        onGroup={onGroup}
        onUngroup={isGroup && primary ? () => onUngroup(primary.id) : undefined}
        onAddConnectionLine={onAddConnectionLine}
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
        onCopyStyle={handleCopyStyle}
        onPasteStyle={handlePasteStyle}
        onSaveInsertStyle={handleSaveInsertStyle}
        onReorder={onReorder}
        onToggleShadow={handleToggleShadow}
        onToggleConstrainProportions={onToggleConstrainProportions}
        onFlip={onFlip}
        onToggleLock={onToggleLock}
        onEditAction={primary ? () => onEditText(primary) : undefined}
      />
    </>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 6,
    gap: 3,
  },
  swatchTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    paddingHorizontal: 6,
    gap: 4,
  },
  swatchCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  borderSwatch: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  noFillSlash: {
    width: 24,
    height: 1.8,
    transform: [{ rotate: '-45deg' }],
  },
  chipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    paddingHorizontal: 8,
    gap: 3,
  },
  aaLabel: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  chipLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  miniValue: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  iconBtn: {
    width: 32,
    height: 32,
  },
  sep: {
    width: 1,
    height: 20,
    marginHorizontal: 2,
  },
});
