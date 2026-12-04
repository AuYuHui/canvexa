import type {
  CanvasDocument, CanvasSemanticAction, CanvasSemanticIdentity, SceneSnapshot, TextEditSession,
} from '@canvexa/core';
import { CanvasSemantics, type CanvasSemanticFocusEvent } from '@canvexa/react-native';
import { useCallback } from 'react';

import './sdk-semantic-focus';
import './sdk-semantic-keyboard';

interface Props {
  scene: SceneSnapshot;
  elements: CanvasDocument['elements'];
  selectedIds: readonly string[];
  groupId?: string;
  disabled: boolean;
  status: string;
  editor: { readonly session: TextEditSession; readonly multiline: boolean } | null;
  onAction: (target: CanvasSemanticIdentity, action: CanvasSemanticAction) => void;
  onCancel: () => void;
  onCommit: (session: TextEditSession) => void;
  onActivationFailure: (session: TextEditSession, reason: string) => void;
}

export function SdkSemantics({
  scene, elements, selectedIds, groupId, disabled, status, editor, onAction, onCancel, onCommit,
}: Props) {
  const onFocusEvent = useCallback((event: CanvasSemanticFocusEvent) => {
    if (event.event === 'focus-requested' || event.event === 'focus-confirmed') {
      console.info('[Canvexa semantics]', JSON.stringify(event));
    }
  }, []);

  return (
    <CanvasSemantics
      scene={scene}
      elements={elements}
      selectedIds={selectedIds}
      groupId={groupId}
      disabled={disabled}
      status={status}
      editor={editor}
      testIDPrefix="sdk-semantics"
      onAction={onAction}
      onCancel={onCancel}
      onCommit={onCommit}
      onFocusEvent={onFocusEvent}
    />
  );
}
