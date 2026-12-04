import type { CanvasPlugin } from '@canvexa/core';

import { boardShapeElement } from './board-shape';
import { fileCardElement } from './file-card';
import { linkCardElement } from './link-card';
import { stickyNoteElement } from './sticky-note';
import { textBoxElement } from './text-box';

/**
 * Canvexa Boards custom element plugin registering sticky notes, 18 vector shapes,
 * text boxes, web link cards, and file attachment cards.
 */
export const boardsPlugin: CanvasPlugin = {
  name: 'canvexa.boards.elements',
  version: 2,
  elements: [stickyNoteElement, boardShapeElement, textBoxElement, linkCardElement, fileCardElement],
};
