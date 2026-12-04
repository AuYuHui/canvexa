import { CanvasEngine, fitCameraToBounds, type Rect } from '@canvexa/core';

import {
  BOARD_ELEMENT_TYPES,
  STICKY_COLORS,
  boardsPlugin,
  createShapeProps,
  createStickyProps,
  createTextBoxProps,
} from '../elements';
import { assertValidBoardId, type BoardScene, type BoardTemplateDescriptor, type BoardTemplateId } from './types';

export interface TemplateDocumentResult {
  readonly serialized: string;
  readonly scenes: readonly BoardScene[];
  readonly elementCount: number;
}

export const BOARD_TEMPLATES: readonly BoardTemplateDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'blank',
    name: 'Blank Board',
    subtitle: 'Open infinite canvas ready for freeform thinking',
    accent: '#2563EB',
  }),
  Object.freeze({
    id: 'brainstorm',
    name: 'Brainstorm Wall',
    subtitle: 'Color-coded sticky clusters for fast ideation',
    accent: '#F59E0B',
  }),
  Object.freeze({
    id: 'flowchart',
    name: 'Product Flowchart',
    subtitle: 'Connected workflow stages with decision gates',
    accent: '#0EA5E9',
  }),
  Object.freeze({
    id: 'kanban',
    name: 'Sprint Kanban',
    subtitle: 'Three-column board with color-coded task stickies',
    accent: '#10B981',
  }),
]);

const REFERENCE_VIEWPORT: readonly [number, number] = [1024, 720];

function makeScene(id: string, name: string, region: Rect, createdAt: number): BoardScene {
  return Object.freeze({
    id,
    name,
    camera: fitCameraToBounds(region, REFERENCE_VIEWPORT, 48),
    region: Object.freeze([...region] as const),
    createdAt,
  });
}

function stickyPreset(presetId: string) {
  return STICKY_COLORS.find((color) => color.id === presetId) ?? STICKY_COLORS[0];
}

function populateBrainstorm(engine: CanvasEngine, now: number): readonly BoardScene[] {
  const butter = stickyPreset('butter');
  const mint = stickyPreset('mint');
  const sky = stickyPreset('sky');
  const blush = stickyPreset('blush');
  const lavender = stickyPreset('lavender');
  const apricot = stickyPreset('apricot');

  engine.transaction('Populate brainstorm template', (tx) => {
    tx.create(BOARD_ELEMENT_TYPES.textbox, {
      id: 'bs-title',
      x: 60,
      y: 36,
      props: createTextBoxProps({
        width: 560,
        height: 60,
        text: 'Q3 Product Brainstorm',
        fontSize: 30,
        fontWeight: 700,
        textColor: '#0F172A',
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.textbox, {
      id: 'bs-subtitle',
      x: 60,
      y: 96,
      props: createTextBoxProps({
        width: 520,
        height: 36,
        text: 'Group quick customer wins on the left and bold bets on the right',
        fontSize: 15,
        fontWeight: 400,
        textColor: '#475569',
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.textbox, {
      id: 'bs-cluster-1-header',
      x: 60,
      y: 164,
      props: createTextBoxProps({
        width: 240,
        height: 44,
        text: 'Quick Wins',
        fontSize: 18,
        fontWeight: 600,
        textColor: '#1E3A8A',
        backgroundColor: '#DBEAFE',
        cornerRadius: 12,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.sticky, {
      id: 'bs-sticky-1',
      x: 60,
      y: 228,
      props: createStickyProps({
        width: 220,
        height: 200,
        text: 'One-tap board templates in gallery header',
        fill: butter.fill,
        textColor: butter.text,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.sticky, {
      id: 'bs-sticky-2',
      x: 304,
      y: 228,
      props: createStickyProps({
        width: 220,
        height: 200,
        text: 'Auto-fit camera when jumping between scenes',
        fill: mint.fill,
        textColor: mint.text,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.sticky, {
      id: 'bs-sticky-3',
      x: 60,
      y: 452,
      props: createStickyProps({
        width: 220,
        height: 200,
        text: 'Offline .tboard share sheet for instant handoff',
        fill: sky.fill,
        textColor: sky.text,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.textbox, {
      id: 'bs-cluster-2-header',
      x: 620,
      y: 164,
      props: createTextBoxProps({
        width: 240,
        height: 44,
        text: 'Bold Bets',
        fontSize: 18,
        fontWeight: 600,
        textColor: '#4C1D95',
        backgroundColor: '#EDE9FE',
        cornerRadius: 12,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.sticky, {
      id: 'bs-sticky-4',
      x: 620,
      y: 228,
      props: createStickyProps({
        width: 220,
        height: 200,
        text: 'Pressure-sensitive highlighter and ink layer',
        fill: blush.fill,
        textColor: blush.text,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.sticky, {
      id: 'bs-sticky-5',
      x: 864,
      y: 228,
      props: createStickyProps({
        width: 220,
        height: 200,
        text: 'Smart snapping guides with magnetic alignment',
        fill: lavender.fill,
        textColor: lavender.text,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.sticky, {
      id: 'bs-sticky-6',
      x: 620,
      y: 452,
      props: createStickyProps({
        width: 220,
        height: 200,
        text: 'Live presentation walkthrough across board scenes',
        fill: apricot.fill,
        textColor: apricot.text,
      }),
    });
  });

  return Object.freeze([
    makeScene('scene-overview', 'Overview', [20, 10, 1100, 680], now),
    makeScene('scene-bold-bets', 'Bold Bets', [590, 140, 520, 540], now + 1),
  ]);
}

function populateFlowchart(engine: CanvasEngine, now: number): readonly BoardScene[] {
  const butter = stickyPreset('butter');

  engine.transaction('Populate flowchart template', (tx) => {
    tx.create(BOARD_ELEMENT_TYPES.textbox, {
      id: 'flow-title',
      x: 60,
      y: 36,
      props: createTextBoxProps({
        width: 480,
        height: 54,
        text: 'Feature Launch Workflow',
        fontSize: 28,
        fontWeight: 700,
        textColor: '#0F172A',
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.shape, {
      id: 'flow-proposal',
      x: 60,
      y: 190,
      props: createShapeProps('rounded-rect', {
        width: 200,
        height: 112,
        fill: '#DBEAFE',
        strokeColor: '#2563EB',
        strokeWidth: 2,
        text: '1. Proposal',
        textColor: '#1E3A8A',
        fontSize: 17,
        shadow: true,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.shape, {
      id: 'flow-review',
      x: 360,
      y: 176,
      props: createShapeProps('diamond', {
        width: 196,
        height: 140,
        fill: '#FEF3C7',
        strokeColor: '#D97706',
        strokeWidth: 2,
        text: 'Design\nApproved?',
        textColor: '#78350F',
        fontSize: 16,
        shadow: true,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.shape, {
      id: 'flow-build',
      x: 660,
      y: 190,
      props: createShapeProps('rect', {
        width: 200,
        height: 112,
        fill: '#EDE9FE',
        strokeColor: '#7C3AED',
        strokeWidth: 2,
        text: '2. Build & QA',
        textColor: '#4C1D95',
        fontSize: 17,
        shadow: true,
      }),
    });

    tx.create(BOARD_ELEMENT_TYPES.shape, {
      id: 'flow-launch',
      x: 960,
      y: 190,
      props: createShapeProps('rounded-rect', {
        width: 200,
        height: 112,
        fill: '#D1FAE5',
        strokeColor: '#059669',
        strokeWidth: 2,
        text: '3. Ship Release',
        textColor: '#065F46',
        fontSize: 17,
        shadow: true,
      }),
    });

    tx.connect({
      id: 'flow-edge-1',
      source: { elementId: 'flow-proposal', portId: 'right' },
      target: { elementId: 'flow-review', portId: 'left' },
      route: 'smoothstep',
      label: 'Submit',
      style: { color: '#2563EB', width: 2.5, cornerRadius: 12, arrowheads: 'target' },
    });

    tx.connect({
      id: 'flow-edge-2',
      source: { elementId: 'flow-review', portId: 'right' },
      target: { elementId: 'flow-build', portId: 'left' },
      route: 'smoothstep',
      label: 'Yes',
      style: { color: '#059669', width: 2.5, cornerRadius: 12, arrowheads: 'target' },
    });

    tx.connect({
      id: 'flow-edge-3',
      source: { elementId: 'flow-build', portId: 'right' },
      target: { elementId: 'flow-launch', portId: 'left' },
      route: 'smoothstep',
      label: 'Verified',
      style: { color: '#7C3AED', width: 2.5, cornerRadius: 12, arrowheads: 'target' },
    });

    tx.create(BOARD_ELEMENT_TYPES.sticky, {
      id: 'flow-note',
      x: 348,
      y: 380,
      props: createStickyProps({
        width: 220,
        height: 150,
        text: 'If changes are requested, iterate on Proposal before Build.',
        fill: butter.fill,
        textColor: butter.text,
        fontSize: 15,
      }),
    });

    tx.connect({
      id: 'flow-edge-4',
      source: { elementId: 'flow-review', portId: 'bottom' },
      target: { elementId: 'flow-note', portId: 'top' },
      route: 'straight',
      label: 'Revise',
      style: { color: '#D97706', width: 2, cornerRadius: 8, arrowheads: 'target' },
    });
  });

  return Object.freeze([
    makeScene('scene-full-flow', 'Full Workflow', [24, 12, 1172, 548], now),
    makeScene('scene-decision', 'Decision Gate', [280, 140, 360, 420], now + 1),
  ]);
}

function populateKanban(engine: CanvasEngine, now: number): readonly BoardScene[] {
  const butter = stickyPreset('butter');
  const sky = stickyPreset('sky');
  const apricot = stickyPreset('apricot');
  const lavender = stickyPreset('lavender');
  const mint = stickyPreset('mint');

  const columns = [
    {
      id: 'todo',
      x: 60,
      title: 'To Do',
      fill: '#F8FAFC',
      stroke: '#CBD5E1',
      badgeBg: '#E2E8F0',
      badgeText: '#1E293B',
      tasks: [
        { id: 'kb-task-1', text: 'Define offline .tboard export UX', color: butter },
        { id: 'kb-task-2', text: 'Add smart alignment snap guides', color: sky },
      ],
    },
    {
      id: 'progress',
      x: 380,
      title: 'In Progress',
      fill: '#EFF6FF',
      stroke: '#93C5FD',
      badgeBg: '#DBEAFE',
      badgeText: '#1E40AF',
      tasks: [
        { id: 'kb-task-3', text: 'Build adaptive tablet & phone chrome', color: apricot },
        { id: 'kb-task-4', text: 'Wire crash-safe autosave journal', color: lavender },
      ],
    },
    {
      id: 'done',
      x: 700,
      title: 'Done',
      fill: '#ECFDF5',
      stroke: '#6EE7B7',
      badgeBg: '#D1FAE5',
      badgeText: '#065F46',
      tasks: [
        { id: 'kb-task-5', text: 'Ship 12 pure-math vector board shapes', color: mint },
      ],
    },
  ] as const;

  engine.transaction('Populate kanban template', (tx) => {
    tx.create(BOARD_ELEMENT_TYPES.textbox, {
      id: 'kb-title',
      x: 60,
      y: 28,
      props: createTextBoxProps({
        width: 440,
        height: 54,
        text: 'Sprint 14 — Canvexa Boards',
        fontSize: 28,
        fontWeight: 700,
        textColor: '#0F172A',
      }),
    });

    for (const column of columns) {
      tx.create(BOARD_ELEMENT_TYPES.shape, {
        id: `kb-col-${column.id}`,
        x: column.x,
        y: 112,
        props: createShapeProps('rounded-rect', {
          width: 284,
          height: 540,
          fill: column.fill,
          strokeColor: column.stroke,
          strokeWidth: 1.5,
          cornerRadius: 18,
          text: '',
          textColor: '#0F172A',
          fontSize: 16,
          align: 'left',
        }),
      });

      tx.create(BOARD_ELEMENT_TYPES.textbox, {
        id: `kb-header-${column.id}`,
        x: column.x + 20,
        y: 132,
        props: createTextBoxProps({
          width: 244,
          height: 44,
          text: column.title,
          fontSize: 18,
          fontWeight: 700,
          textColor: column.badgeText,
          backgroundColor: column.badgeBg,
          cornerRadius: 10,
          align: 'left',
        }),
      });

      column.tasks.forEach((task, taskIndex) => {
        tx.create(BOARD_ELEMENT_TYPES.sticky, {
          id: task.id,
          x: column.x + 24,
          y: 196 + taskIndex * 208,
          props: createStickyProps({
            width: 236,
            height: 184,
            text: task.text,
            fill: task.color.fill,
            textColor: task.color.text,
            fontSize: 17,
          }),
        });
      });
    }
  });

  return Object.freeze([
    makeScene('scene-all-columns', 'All Columns', [28, 12, 988, 668], now),
    makeScene('scene-in-progress', 'In Progress', [356, 92, 332, 580], now + 1),
  ]);
}

export function createTemplateDocument(
  templateId: BoardTemplateId,
  boardId: string,
): TemplateDocumentResult {
  const validId = assertValidBoardId(boardId);
  const engine = new CanvasEngine({ id: validId, plugins: [boardsPlugin] });
  const now = Date.now();

  let scenes: readonly BoardScene[] = Object.freeze([]);
  if (templateId === 'brainstorm') {
    scenes = populateBrainstorm(engine, now);
  } else if (templateId === 'flowchart') {
    scenes = populateFlowchart(engine, now);
  } else if (templateId === 'kanban') {
    scenes = populateKanban(engine, now);
  } else if (templateId !== 'blank') {
    throw new Error(`Unsupported board template: ${String(templateId)}`);
  }

  return Object.freeze({
    serialized: engine.save(),
    scenes,
    elementCount: Object.keys(engine.document.elements).length,
  });
}
