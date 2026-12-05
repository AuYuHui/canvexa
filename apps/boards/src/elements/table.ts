import {
  defineElement,
  type DrawInstruction,
  type ShapeContour,
} from '@canvexa/core';

import {
  BOARD_ELEMENT_TYPES,
  computeVerticalTextOffset,
  createCardinalPorts,
} from './shared';
import {
  TABLE_DEFAULTS,
  computeTableGridLayout,
  isTableElementProps,
  type TableElementProps,
} from './table-ops';

const KAPPA = 0.5522847498;
const ZEBRA_ROW_FILL = '#F8FAFC';

/** Builds a rectangle contour at `(x, y, w, h)` with individual per-corner radii (`tl, tr, br, bl`). */
function buildPerCornerRectContour(
  x: number,
  y: number,
  w: number,
  h: number,
  tl: number,
  tr: number,
  br: number,
  bl: number,
): ShapeContour {
  const maxR = Math.min(w, h) * 0.5;
  const rTL = Math.max(0, Math.min(tl, maxR));
  const rTR = Math.max(0, Math.min(tr, maxR));
  const rBR = Math.max(0, Math.min(br, maxR));
  const rBL = Math.max(0, Math.min(bl, maxR));

  const x2 = x + w;
  const y2 = y + h;
  const segments: ShapeContour['segments'][number][] = [];

  segments.push({ kind: 'line', to: [x2 - rTR, y] });
  if (rTR > 0.01) {
    const k = rTR * KAPPA;
    segments.push({
      kind: 'cubic',
      control1: [x2 - rTR + k, y],
      control2: [x2, y + rTR - k],
      to: [x2, y + rTR],
    });
  }

  segments.push({ kind: 'line', to: [x2, y2 - rBR] });
  if (rBR > 0.01) {
    const k = rBR * KAPPA;
    segments.push({
      kind: 'cubic',
      control1: [x2, y2 - rBR + k],
      control2: [x2 - rBR + k, y2],
      to: [x2 - rBR, y2],
    });
  }

  segments.push({ kind: 'line', to: [x + rBL, y2] });
  if (rBL > 0.01) {
    const k = rBL * KAPPA;
    segments.push({
      kind: 'cubic',
      control1: [x + rBL - k, y2],
      control2: [x, y2 - rBL + k],
      to: [x, y2 - rBL],
    });
  }

  segments.push({ kind: 'line', to: [x, y + rTL] });
  if (rTL > 0.01) {
    const k = rTL * KAPPA;
    segments.push({
      kind: 'cubic',
      control1: [x, y + rTL - k],
      control2: [x + rTL - k, y],
      to: [x + rTL, y],
    });
  }

  return {
    from: [x + rTL, y],
    segments,
    closed: true,
  };
}

export const tableElement = defineElement<TableElementProps>({
  type: BOARD_ELEMENT_TYPES.table,
  version: 1,
  defaults: TABLE_DEFAULTS,
  capabilities: {
    selectable: true,
    draggable: true,
    resizable: true,
    rotatable: true,
    connectable: true,
    editable: true,
    groupable: true,
    exportable: true,
  },
  exportPolicy: 'skia-fallback',
  schema: isTableElementProps,
  ports: ({ width, height }) => createCardinalPorts(width, height),
  semantics: ({ rows, cols, description }) => ({
    label: description && description.trim().length > 0 ? description.trim() : `${rows} by ${cols} table`,
    role: 'text',
    actions: ['select', 'edit'],
  }),
  prepare: (props) => {
    const {
      width,
      height,
      rows,
      cols,
      cells,
      headerRow = true,
      headerCol = false,
      alternatingRows = false,
      roundedCorners = true,
      headerColor = '#E0ECFF',
      borderColor = '#CBD5E1',
      fill = '#FFFFFF',
      textColor = '#0F172A',
      fontSize = 14,
      textAlign = 'left',
      opacity,
    } = props;

    const radius = roundedCorners ? Math.min(10, width * 0.12, height * 0.12) : 0;
    const { colOffsets, colSizes, rowOffsets, rowSizes } = computeTableGridLayout(props);
    const draw: DrawInstruction[] = [];

    // 1. Base white/tinted table surface.
    const outerContour = buildPerCornerRectContour(0, 0, width, height, radius, radius, radius, radius);
    draw.push({
      kind: 'shape',
      contours: [outerContour],
      fillRule: 'nonzero',
      fill,
    });

    // 2. Alternating row zebra fills (body rows only).
    if (alternatingRows && rows > 1) {
      const startRow = headerRow ? 1 : 0;
      for (let r = startRow; r < rows; r += 1) {
        if ((r - startRow) % 2 !== 1) continue;
        const ry = rowOffsets[r];
        const rh = rowSizes[r];
        const isFirst = r === 0;
        const isLast = r === rows - 1;
        draw.push({
          kind: 'shape',
          contours: [
            buildPerCornerRectContour(
              0,
              ry,
              width,
              rh,
              isFirst ? radius : 0,
              isFirst ? radius : 0,
              isLast ? radius : 0,
              isLast ? radius : 0,
            ),
          ],
          fillRule: 'nonzero',
          fill: ZEBRA_ROW_FILL,
        });
      }
    }

    // 3. Header row fill.
    if (headerRow && rows >= 1) {
      const rh = rowSizes[0];
      const isOnlyRow = rows === 1;
      draw.push({
        kind: 'shape',
        contours: [
          buildPerCornerRectContour(
            0,
            0,
            width,
            rh,
            radius,
            radius,
            isOnlyRow ? radius : 0,
            isOnlyRow ? radius : 0,
          ),
        ],
        fillRule: 'nonzero',
        fill: headerColor,
      });
    }

    // 4. Header column fill (below header row if headerRow is also active).
    if (headerCol && cols >= 1) {
      const startRow = headerRow && rows > 1 ? 1 : 0;
      const topY = rowOffsets[startRow];
      const colH = Math.max(1, height - topY);
      const cw = colSizes[0];
      const isOnlyCol = cols === 1;
      draw.push({
        kind: 'shape',
        contours: [
          buildPerCornerRectContour(
            0,
            topY,
            cw,
            colH,
            startRow === 0 ? radius : 0,
            startRow === 0 && isOnlyCol ? radius : 0,
            isOnlyCol ? radius : 0,
            radius,
          ),
        ],
        fillRule: 'nonzero',
        fill: headerColor,
      });
    }

    // 5. Internal 1dp grid hairlines (inset by 0.5dp to stay strictly inside [0, 0, width, height]).
    const lineInset = Math.min(0.75, Math.min(width, height) * 0.05);
    for (let r = 1; r < rows; r += 1) {
      const y = rowOffsets[r];
      draw.push({
        kind: 'line',
        from: [lineInset, y],
        to: [Math.max(lineInset, width - lineInset), y],
        color: borderColor,
        width: 1,
      });
    }
    for (let c = 1; c < cols; c += 1) {
      const x = colOffsets[c];
      draw.push({
        kind: 'line',
        from: [x, lineInset],
        to: [x, Math.max(lineInset, height - lineInset)],
        color: borderColor,
        width: 1,
      });
    }

    // 6. Crisp outer border drawn last so rounded corners frame internal fills cleanly.
    draw.push({
      kind: 'shape',
      contours: [outerContour],
      fillRule: 'nonzero',
      stroke: {
        color: borderColor,
        width: 1.5,
        alignment: 'inside',
        join: 'round',
      },
    });

    // 7. Padded cell text inside each non-empty cell.
    const lineHeight = Math.max(1, Math.round(fontSize * 1.32));
    for (let r = 0; r < rows; r += 1) {
      const ry = rowOffsets[r];
      const rh = rowSizes[r];
      for (let c = 0; c < cols; c += 1) {
        const cellText = cells[r]?.[c] ?? '';
        if (cellText.length === 0) continue;
        const cx = colOffsets[c];
        const cw = colSizes[c];
        const padX = Math.min(10, Math.max(2, Math.floor(cw * 0.09)));
        const padY = Math.min(8, Math.max(2, Math.floor(rh * 0.14)));
        const textW = Math.max(1, cw - padX * 2);
        const textH = Math.max(1, rh - padY * 2);
        const vOffset = computeVerticalTextOffset(textH, cellText, textW, fontSize, lineHeight, 'middle');
        const isHeaderCell = (headerRow && r === 0) || (headerCol && c === 0);

        draw.push({
          kind: 'text',
          at: [cx + padX, ry + padY + vOffset],
          text: cellText,
          color: textColor,
          size: fontSize,
          paragraph: {
            width: textW,
            height: Math.max(1, textH - vOffset),
            align: textAlign,
            lineHeight,
            fontWeight: isHeaderCell ? 600 : 400,
          },
        });
      }
    }

    return {
      bounds: [0, 0, width, height],
      draw,
      ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
    };
  },
});
