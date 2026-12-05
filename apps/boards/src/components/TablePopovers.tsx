import { useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { CanvasEngine, ElementRecord, JsonObject } from '@canvexa/core';
import {
  addTableCol, addTableRow, distributeTableColsEvenly, distributeTableRowsEvenly,
  isTableElementProps, MAX_TABLE_COLS, MAX_TABLE_ROWS, MIN_TABLE_COLS, MIN_TABLE_ROWS,
  removeTableCol, removeTableRow, resizeTableToFitContent, TABLE_HEADER_COLOR_SWATCHES,
  updateTableCell,
  type TableElementProps, type TableTextAlign,
} from '../elements';
import { AdaptiveSheet, AnimatedPillButton } from './ui/MotionPrimitives';
import { CheckIcon, ColorWheelIcon } from './ui/icons';
import type { BoardsTheme } from './ui/theme';

export interface TableLayoutPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly table: TableElementProps;
  readonly onCommit: (label: string, next: TableElementProps) => void;
}

export function TableLayoutPopover({
  visible,
  onClose,
  theme,
  table,
  onCommit,
}: TableLayoutPopoverProps) {
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Table Layout" maxWidth={330} anchored>
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>ROWS</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{table.rows}</Text>
        </View>
        <View style={styles.rowGap}>
          <AnimatedPillButton
            disabled={table.rows <= MIN_TABLE_ROWS}
            onPress={() => onCommit('Remove table row', removeTableRow(table))}
            testID="table-remove-row"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>− Row</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            disabled={table.rows >= MAX_TABLE_ROWS}
            onPress={() => onCommit('Add table row', addTableRow(table))}
            testID="table-add-row"
            style={[styles.flexBtn, { backgroundColor: theme.accentSoft }]}
          >
            <Text style={[styles.chipText, { color: theme.accent }]}>+ Row</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>COLUMNS</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{table.cols}</Text>
        </View>
        <View style={styles.rowGap}>
          <AnimatedPillButton
            disabled={table.cols <= MIN_TABLE_COLS}
            onPress={() => onCommit('Remove table column', removeTableCol(table))}
            testID="table-remove-col"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>− Col</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            disabled={table.cols >= MAX_TABLE_COLS}
            onPress={() => onCommit('Add table column', addTableCol(table))}
            testID="table-add-col"
            style={[styles.flexBtn, { backgroundColor: theme.accentSoft }]}
          >
            <Text style={[styles.chipText, { color: theme.accent }]}>+ Col</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>DISTRIBUTE & FIT</Text>
        <View style={styles.rowGap}>
          <AnimatedPillButton
            onPress={() => { onCommit('Distribute rows', distributeTableRowsEvenly(table)); onClose(); }}
            testID="table-distribute-rows"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>Distribute Rows</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => { onCommit('Distribute columns', distributeTableColsEvenly(table)); onClose(); }}
            testID="table-distribute-cols"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>Distribute Cols</Text>
          </AnimatedPillButton>
        </View>
        <AnimatedPillButton
          onPress={() => { onCommit('Fit table to content', resizeTableToFitContent(table)); onClose(); }}
          testID="table-fit-content"
          style={[styles.fullActionBtn, { backgroundColor: theme.surfaceMuted, marginTop: 8 }]}
        >
          <Text style={[styles.chipText, { color: theme.textPrimary }]}>Fit to Content</Text>
        </AnimatedPillButton>
      </View>
    </AdaptiveSheet>
  );
}

export interface TableStylePopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly table: TableElementProps;
  readonly onCommit: (label: string, next: TableElementProps) => void;
  readonly onOpenCustomHeaderColor?: () => void;
}

export function TableStylePopover({
  visible,
  onClose,
  theme,
  table,
  onCommit,
  onOpenCustomHeaderColor,
}: TableStylePopoverProps) {
  const headerColor = table.headerColor ?? '#E0ECFF';
  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Table Style" maxWidth={330} anchored>
      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>HEADER COLOR</Text>
        <View style={styles.swatchRow}>
          {TABLE_HEADER_COLOR_SWATCHES.map((swatch) => {
            const active = headerColor.toLowerCase() === swatch.color.toLowerCase();
            return (
              <AnimatedPillButton
                key={swatch.id}
                onPress={() => onCommit('Table header color', { ...table, headerColor: swatch.color })}
                testID={`table-header-color-${swatch.id}`}
                style={[
                  styles.swatchCircle,
                  {
                    backgroundColor: swatch.color,
                    borderColor: active ? theme.accent : theme.cardBorder,
                    borderWidth: active ? 2.5 : 1,
                  },
                ]}
              >
                {active ? <CheckIcon size={13} color="#0F172A" /> : null}
              </AnimatedPillButton>
            );
          })}
          {onOpenCustomHeaderColor ? (
            <AnimatedPillButton
              onPress={() => { onClose(); onOpenCustomHeaderColor(); }}
              accessibilityLabel="Custom table header color"
              testID="table-header-custom-color"
              style={[styles.swatchCircle, { borderColor: theme.cardBorder, borderWidth: 1 }]}
            >
              <ColorWheelIcon size={24} />
            </AnimatedPillButton>
          ) : null}
        </View>
      </View>

      <View style={[styles.switchRow, { borderTopColor: theme.divider }]}>
        <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Header Row</Text>
        <Switch
          value={table.headerRow !== false}
          onValueChange={(headerRow) => onCommit('Toggle header row', { ...table, headerRow })}
          testID="table-header-row-switch"
          trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
        />
      </View>
      <View style={[styles.switchRow, { borderTopColor: theme.divider }]}>
        <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Header Column</Text>
        <Switch
          value={table.headerCol === true}
          onValueChange={(headerCol) => onCommit('Toggle header column', { ...table, headerCol })}
          testID="table-header-col-switch"
          trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
        />
      </View>
      <View style={[styles.switchRow, { borderTopColor: theme.divider }]}>
        <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Alternating Rows</Text>
        <Switch
          value={table.alternatingRows === true}
          onValueChange={(alternatingRows) => onCommit('Toggle alternating rows', { ...table, alternatingRows })}
          testID="table-alternating-rows-switch"
          trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
        />
      </View>
      <View style={[styles.switchRow, { borderTopColor: theme.divider }]}>
        <Text style={[styles.switchLabel, { color: theme.textPrimary }]}>Rounded Corners</Text>
        <Switch
          value={table.roundedCorners !== false}
          onValueChange={(roundedCorners) => onCommit('Toggle table corners', { ...table, roundedCorners })}
          testID="table-rounded-corners-switch"
          trackColor={{ false: theme.surfaceMuted, true: theme.accent }}
        />
      </View>
    </AdaptiveSheet>
  );
}

export interface TableTextPopoverProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly theme: BoardsTheme;
  readonly table: TableElementProps;
  readonly onCommit: (label: string, next: TableElementProps) => void;
  readonly onOpenCellEditor: () => void;
}

export function TableTextPopover({
  visible,
  onClose,
  theme,
  table,
  onCommit,
  onOpenCellEditor,
}: TableTextPopoverProps) {
  const fontSize = table.fontSize ?? 14;
  const align: TableTextAlign = table.textAlign ?? 'left';

  return (
    <AdaptiveSheet visible={visible} onClose={onClose} theme={theme} title="Table Text" maxWidth={310} anchored>
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>FONT SIZE</Text>
          <Text style={[styles.valueLabel, { color: theme.textPrimary }]}>{fontSize}pt</Text>
        </View>
        <View style={styles.rowGap}>
          <AnimatedPillButton
            onPress={() => onCommit('Decrease table font size', { ...table, fontSize: Math.max(10, fontSize - 2) })}
            testID="table-font-dec"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>A−</Text>
          </AnimatedPillButton>
          <AnimatedPillButton
            onPress={() => onCommit('Increase table font size', { ...table, fontSize: Math.min(32, fontSize + 2) })}
            testID="table-font-inc"
            style={[styles.flexBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>A+</Text>
          </AnimatedPillButton>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.textMuted }]}>ALIGNMENT</Text>
        <View style={styles.rowGap}>
          {(['left', 'center', 'right'] as const).map((a) => (
            <AnimatedPillButton
              key={a}
              active={align === a}
              theme={theme}
              onPress={() => onCommit('Table text alignment', { ...table, textAlign: a })}
              testID={`table-align-${a}`}
              style={[styles.flexBtn, { backgroundColor: align === a ? theme.accentSoft : theme.surfaceMuted }]}
            >
              <Text style={[styles.chipText, { color: align === a ? theme.accent : theme.textPrimary }]}>
                {a === 'left' ? 'Left' : a === 'center' ? 'Center' : 'Right'}
              </Text>
            </AnimatedPillButton>
          ))}
        </View>
      </View>

      <AnimatedPillButton
        onPress={() => { onClose(); onOpenCellEditor(); }}
        testID="table-open-cell-editor"
        style={[styles.fullActionBtn, { backgroundColor: theme.accentSoft }]}
      >
        <Text style={[styles.chipText, { color: theme.accent }]}>Edit Cells…</Text>
      </AnimatedPillButton>
    </AdaptiveSheet>
  );
}

export interface TableCellEditorModalProps {
  readonly record: ElementRecord | null;
  readonly engine: CanvasEngine;
  readonly theme: BoardsTheme;
  readonly onClose: () => void;
  readonly onSaved?: () => void;
}

/** Interactive grid editor for editing table cells and adding rows/cols in 1 atomic Undo step. */
export function TableCellEditorModal({
  record,
  engine,
  theme,
  onClose,
  onSaved,
}: TableCellEditorModalProps) {
  const recordId = record?.id ?? '';
  const initialTable = record && isTableElementProps(record.props) ? record.props : null;

  const [draftState, setDraftState] = useState<{
    readonly recordId: string;
    readonly table: TableElementProps | null;
    readonly activeRow: number;
    readonly activeCol: number;
  }>({ recordId: '', table: null, activeRow: 0, activeCol: 0 });

  if (!record || !initialTable) return null;

  const table = draftState.recordId === recordId && draftState.table ? draftState.table : initialTable;
  const activeRow = draftState.recordId === recordId
    ? Math.min(table.rows - 1, Math.max(0, draftState.activeRow))
    : 0;
  const activeCol = draftState.recordId === recordId
    ? Math.min(table.cols - 1, Math.max(0, draftState.activeCol))
    : 0;
  const activeValue = table.cells[activeRow]?.[activeCol] ?? '';

  const updateDraft = (nextTable: TableElementProps, r = activeRow, c = activeCol) => {
    setDraftState({ recordId, table: nextTable, activeRow: r, activeCol: c });
  };

  const stepNextCell = () => {
    const nextCol = activeCol + 1;
    if (nextCol < table.cols) {
      updateDraft(table, activeRow, nextCol);
    } else if (activeRow + 1 < table.rows) {
      updateDraft(table, activeRow + 1, 0);
    } else {
      updateDraft(table, 0, 0);
    }
  };

  const handleSave = () => {
    engine.transaction('Edit table cells', (tx) => {
      tx.setProps(record.id, table as JsonObject);
    });
    onSaved?.();
    onClose();
  };

  return (
    <AdaptiveSheet visible onClose={onClose} theme={theme} title="Edit Table Cells" maxWidth={480}>
      <View style={styles.editorCol}>
        <View style={styles.rowBetween}>
          <Text style={[styles.label, { color: theme.textMuted }]}>
            CELL R{activeRow + 1} · C{activeCol + 1}
          </Text>
          <View style={styles.miniBtnRow}>
            <AnimatedPillButton
              disabled={table.rows >= MAX_TABLE_ROWS}
              onPress={() => updateDraft(addTableRow(table))}
              testID="table-editor-add-row"
              style={[styles.miniBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.miniBtnText, { color: theme.textPrimary }]}>+ Row</Text>
            </AnimatedPillButton>
            <AnimatedPillButton
              disabled={table.cols >= MAX_TABLE_COLS}
              onPress={() => updateDraft(addTableCol(table))}
              testID="table-editor-add-col"
              style={[styles.miniBtn, { backgroundColor: theme.surfaceMuted }]}
            >
              <Text style={[styles.miniBtnText, { color: theme.textPrimary }]}>+ Col</Text>
            </AnimatedPillButton>
          </View>
        </View>

        <View style={styles.cellInputRow}>
          <TextInput
            value={activeValue}
            onChangeText={(text) => updateDraft(updateTableCell(table, activeRow, activeCol, text))}
            onSubmitEditing={stepNextCell}
            returnKeyType="next"
            placeholder={`Enter text for R${activeRow + 1}C${activeCol + 1}...`}
            placeholderTextColor={theme.textMuted}
            testID="table-cell-input"
            style={[
              styles.cellInput,
              { color: theme.textPrimary, backgroundColor: theme.surfaceMuted, borderColor: theme.accent },
            ]}
          />
          <AnimatedPillButton
            onPress={stepNextCell}
            testID="table-cell-next"
            style={[styles.nextBtn, { backgroundColor: theme.surfaceMuted }]}
          >
            <Text style={[styles.chipText, { color: theme.textPrimary }]}>Next</Text>
          </AnimatedPillButton>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <ScrollView showsVerticalScrollIndicator={false} style={styles.gridScroll}>
            <View style={[styles.gridTable, { borderColor: theme.cardBorder }]}>
              {table.cells.map((rowCells, r) => (
                <View key={`r-${r}`} style={styles.gridRow}>
                  {rowCells.map((cell, c) => {
                    const selected = r === activeRow && c === activeCol;
                    const isHeader = (table.headerRow !== false && r === 0) || (table.headerCol === true && c === 0);
                    return (
                      <AnimatedPillButton
                        key={`c-${r}-${c}`}
                        onPress={() => updateDraft(table, r, c)}
                        testID={`table-cell-${r}-${c}`}
                        style={[
                          styles.gridCell,
                          {
                            borderColor: selected ? theme.accent : theme.cardBorder,
                            borderWidth: selected ? 2 : 0.75,
                            backgroundColor: selected
                              ? theme.accentSoft
                              : isHeader
                                ? (table.headerColor ?? '#E0ECFF')
                                : theme.surfaceMuted,
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={2}
                          style={[
                            styles.gridCellText,
                            {
                              color: isHeader && !selected ? '#0F172A' : theme.textPrimary,
                              fontWeight: isHeader ? '700' : '500',
                            },
                          ]}
                        >
                          {cell || (isHeader ? `Header ${c + 1}` : '—')}
                        </Text>
                      </AnimatedPillButton>
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>
        </ScrollView>

        <AnimatedPillButton
          onPress={handleSave}
          testID="table-cells-save"
          style={[styles.saveBtn, { backgroundColor: theme.accent }]}
        >
          <Text style={[styles.saveLabel, { color: theme.textOnAccent }]}>Save Table</Text>
        </AnimatedPillButton>
      </View>
    </AdaptiveSheet>
  );
}

const styles = StyleSheet.create({
  section: {
    marginBottom: 14,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  valueLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  rowGap: {
    flexDirection: 'row',
    gap: 8,
  },
  flexBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 11,
  },
  fullActionBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  swatchCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  editorCol: {
    gap: 10,
  },
  miniBtnRow: {
    flexDirection: 'row',
    gap: 6,
  },
  miniBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  cellInputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  cellInput: {
    flex: 1,
    height: 40,
    borderWidth: 1.5,
    borderRadius: 11,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  nextBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 11,
  },
  gridScroll: {
    maxHeight: 240,
  },
  gridTable: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  gridRow: {
    flexDirection: 'row',
  },
  gridCell: {
    width: 104,
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 0,
    justifyContent: 'center',
  },
  gridCellText: {
    fontSize: 12,
    textAlign: 'left',
  },
  saveBtn: {
    paddingVertical: 11,
    borderRadius: 12,
  },
  saveLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
});
