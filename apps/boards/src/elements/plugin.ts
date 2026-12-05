import type { CanvasPlugin } from '@canvexa/core';

import { boardShapeElement } from './board-shape';
import { fileCardElement } from './file-card';
import { linkCardElement } from './link-card';
import { stickyNoteElement } from './sticky-note';
import { tableElement } from './table';
import { textBoxElement } from './text-box';

/**
 * Canvexa Boards custom element plugin registering sticky notes, 64 vector shapes,
 * text boxes, native tables, web link cards, and file attachment cards.
 */
export const boardsPlugin: CanvasPlugin = {
  name: 'canvexa.boards.elements',
  version: 3,
  elements: [stickyNoteElement, boardShapeElement, textBoxElement, tableElement, linkCardElement, fileCardElement],
};
