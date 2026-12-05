import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Point } from '@canvexa/core';
import { glassPanelStyle, useBoardLayout, type BoardsTheme } from './ui/theme';

export type ContextMenuTargetKind = 'element' | 'selection' | 'connector' | 'blank';

export interface BoardContextMenuRequest {
  readonly screenPoint: Point;
  readonly worldPoint: Point;
  readonly target: ContextMenuTargetKind;
  readonly elementId?: string;
}

export type CanvasContextMenuActionId =
  | 'paste-here'
  | 'new-sticky-here'
  | 'new-text-here'
  | 'select-all'
  | 'quick-look'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'duplicate'
  | 'copy-style'
  | 'paste-style'
  | 'save-insert-style'
  | 'bring-to-front'
  | 'send-to-back'
  | 'make-editable'
  | 'break-apart'
  | 'table-edit-cells'
  | 'table-distribute-rows'
  | 'table-distribute-cols'
  | 'table-fit-content'
  | 'group'
  | 'ungroup'
  | 'add-connection'
  | 'lock'
  | 'unlock'
  | 'description'
  | 'delete';

export interface CanvasContextMenuProps {
  readonly request: BoardContextMenuRequest | null;
  readonly theme: BoardsTheme;
  readonly selectedCount: number;
  readonly anyLocked: boolean;
  readonly isSingleGroup: boolean;
  readonly isAttachment: boolean;
  readonly canMakeEditable?: boolean;
  readonly canBreakApart?: boolean;
  readonly isTable?: boolean;
  readonly canCopyStyle: boolean;
  readonly hasCopiedStyle: boolean;
  readonly onAction: (action: CanvasContextMenuActionId, request: BoardContextMenuRequest) => void;
  readonly onDismiss: () => void;
}

interface MenuItem {
  readonly id: CanvasContextMenuActionId;
  readonly label: string;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly separatorBefore?: boolean;
}

const MENU_WIDTH = 216;
const ESTIMATED_MAX_HEIGHT = 360;

export function CanvasContextMenu({
  request,
  theme,
  selectedCount,
  anyLocked,
  isSingleGroup,
  isAttachment,
  canMakeEditable = false,
  canBreakApart = false,
  isTable = false,
  canCopyStyle,
  hasCopiedStyle,
  onAction,
  onDismiss,
}: CanvasContextMenuProps) {
  const layout = useBoardLayout();

  if (!request) return null;

  const items: MenuItem[] = [];
  if (request.target === 'blank') {
    items.push(
      { id: 'paste-here', label: 'Paste Here' },
      { id: 'new-sticky-here', label: 'New Sticky Here', separatorBefore: true },
      { id: 'new-text-here', label: 'New Text Here' },
      { id: 'select-all', label: 'Select All', separatorBefore: true },
    );
  } else if (anyLocked) {
    items.push(
      { id: 'unlock', label: 'Unlock' },
      { id: 'paste', label: 'Paste', separatorBefore: true },
      { id: 'description', label: 'Description' },
    );
  } else {
    if (isAttachment && selectedCount === 1) {
      items.push({ id: 'quick-look', label: 'Quick Look' });
    }
    if (canMakeEditable && selectedCount === 1) {
      items.push({ id: 'make-editable', label: 'Make Editable' });
    }
    if (canBreakApart && selectedCount === 1) {
      items.push({ id: 'break-apart', label: 'Break Apart' });
    }
    if (isTable && selectedCount === 1) {
      items.push(
        { id: 'table-edit-cells', label: 'Edit Cells' },
        { id: 'table-distribute-rows', label: 'Distribute Rows Evenly' },
        { id: 'table-distribute-cols', label: 'Distribute Cols Evenly' },
        { id: 'table-fit-content', label: 'Fit to Content' },
      );
    }
    items.push(
      { id: 'cut', label: 'Cut', separatorBefore: isAttachment && selectedCount === 1 },
      { id: 'copy', label: 'Copy' },
      { id: 'paste', label: 'Paste' },
      { id: 'duplicate', label: 'Duplicate' },
      { id: 'bring-to-front', label: 'Bring to Front', separatorBefore: true },
      { id: 'send-to-back', label: 'Send to Back' },
    );
    if (canCopyStyle) {
      items.push(
        { id: 'copy-style', label: 'Copy Style', separatorBefore: true },
        { id: 'paste-style', label: 'Paste Style', disabled: !hasCopiedStyle },
        { id: 'save-insert-style', label: 'Save as Insert Style' },
      );
    }
    if (isSingleGroup) {
      items.push({ id: 'ungroup', label: 'Ungroup', separatorBefore: true });
    } else if (selectedCount >= 2) {
      items.push(
        { id: 'group', label: 'Group', separatorBefore: true },
        { id: 'add-connection', label: 'Add Connection Line' },
      );
    }
    items.push(
      { id: 'lock', label: 'Lock', separatorBefore: true },
      { id: 'delete', label: 'Delete', danger: true, separatorBefore: true },
    );
  }

  const [sx, sy] = request.screenPoint;
  const left = Math.max(12, Math.min(layout.width - MENU_WIDTH - 12, sx));
  const estHeight = Math.min(ESTIMATED_MAX_HEIGHT, items.length * 38 + 16);
  const top = Math.max(64, Math.min(layout.height - estHeight - 24, sy));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none" testID="canvas-context-menu-overlay">
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onDismiss}
        accessibilityLabel="Dismiss context menu"
      />
      <View
        style={[
          glassPanelStyle(theme, 16),
          styles.menu,
          { left, top, width: MENU_WIDTH, maxHeight: ESTIMATED_MAX_HEIGHT },
        ]}
        testID="canvas-context-menu"
      >
        <ScrollView showsVerticalScrollIndicator={false}>
          {items.map((item) => (
            <View key={item.id}>
              {item.separatorBefore ? <View style={[styles.sep, { backgroundColor: theme.divider }]} /> : null}
              <Pressable
                disabled={item.disabled}
                onPress={() => {
                  onDismiss();
                  onAction(item.id, request);
                }}
                testID={`ctx-menu-${item.id}`}
                style={({ pressed }) => [
                  styles.row,
                  pressed && !item.disabled ? { backgroundColor: theme.accentSoft } : null,
                  item.disabled ? styles.disabled : null,
                ]}
              >
                <Text
                  style={[
                    styles.rowLabel,
                    { color: item.danger ? theme.danger : theme.textPrimary },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: {
    position: 'absolute',
    paddingVertical: 6,
    zIndex: 45,
  },
  row: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    marginHorizontal: 4,
  },
  rowLabel: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  sep: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
    marginHorizontal: 10,
  },
  disabled: {
    opacity: 0.38,
  },
});
