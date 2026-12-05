import { StyleSheet, Text, View } from 'react-native';
import type { BoardShapeKind } from '../../elements';

export interface IconProps {
  readonly size?: number;
  readonly color?: string;
  readonly filled?: boolean;
}

export function BackIcon({ size = 18, color = '#0F172A' }: IconProps) {
  const arm = size * 0.46;
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: arm,
          height: arm,
          borderLeftWidth: 2,
          borderBottomWidth: 2,
          borderColor: color,
          transform: [{ translateX: size * 0.1 }, { rotate: '45deg' }],
        }}
      />
    </View>
  );
}

export function ChevronIcon({
  size = 14,
  color = '#475569',
  direction = 'down',
}: IconProps & { readonly direction?: 'up' | 'down' | 'left' | 'right' }) {
  const arm = size * 0.44;
  const deg = direction === 'down' ? '-45deg' : direction === 'up' ? '135deg' : direction === 'left' ? '45deg' : '-135deg';
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: arm,
          height: arm,
          borderLeftWidth: 1.8,
          borderBottomWidth: 1.8,
          borderColor: color,
          transform: [{ rotate: deg }],
        }}
      />
    </View>
  );
}

export function PlusIcon({ size = 18, color = '#0F172A' }: IconProps) {
  const stroke = Math.max(1.8, size * 0.11);
  const len = size * 0.68;
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View style={{ position: 'absolute', width: len, height: stroke, borderRadius: stroke, backgroundColor: color }} />
      <View style={{ position: 'absolute', width: stroke, height: len, borderRadius: stroke, backgroundColor: color }} />
    </View>
  );
}

export function CloseIcon({ size = 16, color = '#0F172A' }: IconProps) {
  const stroke = Math.max(1.8, size * 0.11);
  const len = size * 0.72;
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          position: 'absolute',
          width: len,
          height: stroke,
          borderRadius: stroke,
          backgroundColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: len,
          height: stroke,
          borderRadius: stroke,
          backgroundColor: color,
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

export function CheckIcon({ size = 16, color = '#2563EB' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.56,
          height: size * 0.3,
          borderLeftWidth: 2,
          borderBottomWidth: 2,
          borderColor: color,
          transform: [{ translateY: -size * 0.06 }, { rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

export function SearchIcon({ size = 16, color = '#64748B' }: IconProps) {
  const ring = size * 0.6;
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: ring,
          height: ring,
          borderRadius: ring / 2,
          borderWidth: 1.8,
          borderColor: color,
          transform: [{ translateX: -size * 0.1 }, { translateY: -size * 0.1 }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: size * 0.34,
          height: 1.8,
          borderRadius: 1,
          backgroundColor: color,
          transform: [{ translateX: size * 0.24 }, { translateY: size * 0.24 }, { rotate: '45deg' }],
        }}
      />
    </View>
  );
}

export function StarIcon({ size = 16, color = '#F59E0B', filled = false }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <Text style={{ fontSize: size * 0.92, lineHeight: size, color, fontWeight: '600' }}>
        {filled ? '★' : '☆'}
      </Text>
    </View>
  );
}

export function SidebarIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.84,
          height: size * 0.68,
          borderRadius: 3.5,
          borderWidth: 1.6,
          borderColor: color,
          flexDirection: 'row',
          overflow: 'hidden',
        }}
      >
        <View style={{ width: '34%', height: '100%', borderRightWidth: 1.5, borderRightColor: color }} />
      </View>
    </View>
  );
}

export function GridViewIcon({ size = 16, color = '#0F172A' }: IconProps) {
  const cell = size * 0.34;
  return (
    <View style={[styles.box, { width: size, height: size, gap: 2.5 }]}>
      <View style={styles.rowGap2}>
        <View style={{ width: cell, height: cell, borderRadius: 2, borderWidth: 1.5, borderColor: color }} />
        <View style={{ width: cell, height: cell, borderRadius: 2, borderWidth: 1.5, borderColor: color }} />
      </View>
      <View style={styles.rowGap2}>
        <View style={{ width: cell, height: cell, borderRadius: 2, borderWidth: 1.5, borderColor: color }} />
        <View style={{ width: cell, height: cell, borderRadius: 2, borderWidth: 1.5, borderColor: color }} />
      </View>
    </View>
  );
}

export function ListViewIcon({ size = 16, color = '#0F172A' }: IconProps) {
  const bar = size * 0.68;
  return (
    <View style={[styles.box, { width: size, height: size, gap: 3 }]}>
      <View style={{ width: bar, height: 1.8, borderRadius: 1, backgroundColor: color }} />
      <View style={{ width: bar, height: 1.8, borderRadius: 1, backgroundColor: color }} />
      <View style={{ width: bar, height: 1.8, borderRadius: 1, backgroundColor: color }} />
    </View>
  );
}

export function UndoIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.56,
          height: size * 0.44,
          borderTopWidth: 1.8,
          borderRightWidth: 1.8,
          borderBottomWidth: 1.8,
          borderColor: color,
          borderTopRightRadius: size * 0.24,
          borderBottomRightRadius: size * 0.24,
          transform: [{ translateY: size * 0.08 }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: size * 0.24,
          height: size * 0.24,
          borderLeftWidth: 1.8,
          borderTopWidth: 1.8,
          borderColor: color,
          transform: [{ translateX: -size * 0.16 }, { translateY: -size * 0.14 }, { rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

export function RedoIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={{ transform: [{ scaleX: -1 }] }}>
      <UndoIcon size={size} color={color} />
    </View>
  );
}

export function MarqueeIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.72,
          height: size * 0.72,
          borderRadius: 3,
          borderWidth: 1.6,
          borderStyle: 'dashed',
          borderColor: color,
        }}
      />
    </View>
  );
}

export function MiniMapIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.82,
          height: size * 0.62,
          borderRadius: 3,
          borderWidth: 1.6,
          borderColor: color,
          padding: 2,
          justifyContent: 'flex-end',
          alignItems: 'flex-end',
        }}
      >
        <View style={{ width: size * 0.28, height: size * 0.2, borderRadius: 1.5, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function ShareIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          position: 'absolute',
          bottom: size * 0.14,
          width: size * 0.64,
          height: size * 0.42,
          borderLeftWidth: 1.7,
          borderRightWidth: 1.7,
          borderBottomWidth: 1.7,
          borderColor: color,
          borderBottomLeftRadius: 3,
          borderBottomRightRadius: 3,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: size * 0.18,
          width: 1.7,
          height: size * 0.46,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: size * 0.18,
          width: size * 0.26,
          height: size * 0.26,
          borderTopWidth: 1.7,
          borderLeftWidth: 1.7,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  );
}

export function MoreDotsIcon({ size = 18, color = '#0F172A' }: IconProps) {
  const dot = Math.max(2.6, size * 0.16);
  return (
    <View style={[styles.box, styles.rowGap2, { width: size, height: size }]}>
      <View style={{ width: dot, height: dot, borderRadius: dot, backgroundColor: color }} />
      <View style={{ width: dot, height: dot, borderRadius: dot, backgroundColor: color }} />
      <View style={{ width: dot, height: dot, borderRadius: dot, backgroundColor: color }} />
    </View>
  );
}

export function StickyNoteIcon({ size = 20, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.74,
          height: size * 0.74,
          borderRadius: 3.5,
          borderWidth: 1.7,
          borderColor: color,
          justifyContent: 'flex-end',
          alignItems: 'flex-end',
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: size * 0.26,
            height: size * 0.26,
            borderTopWidth: 1.6,
            borderLeftWidth: 1.6,
            borderColor: color,
            borderTopLeftRadius: 2,
          }}
        />
      </View>
    </View>
  );
}

export function ShapesIcon({ size = 20, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          position: 'absolute',
          left: size * 0.14,
          top: size * 0.16,
          width: size * 0.42,
          height: size * 0.42,
          borderRadius: size * 0.21,
          borderWidth: 1.6,
          borderColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: size * 0.14,
          bottom: size * 0.14,
          width: size * 0.44,
          height: size * 0.44,
          borderRadius: 2.5,
          borderWidth: 1.6,
          borderColor: color,
        }}
      />
    </View>
  );
}

export function TextBoxIcon({ size = 20, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <Text style={{ fontSize: size * 0.72, fontWeight: '700', color, letterSpacing: -0.5 }}>Aa</Text>
    </View>
  );
}

export function DrawIcon({ size = 20, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.26,
          height: size * 0.76,
          borderRadius: 2,
          borderWidth: 1.6,
          borderColor: color,
          transform: [{ rotate: '38deg' }],
          justifyContent: 'flex-end',
          alignItems: 'center',
          paddingBottom: 1,
        }}
      >
        <View style={{ width: '100%', height: 1.5, backgroundColor: color, marginBottom: 2 }} />
      </View>
    </View>
  );
}

export function ConnectIcon({ size = 20, color = '#0F172A' }: IconProps) {
  const node = size * 0.22;
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          position: 'absolute',
          width: size * 0.56,
          height: 1.7,
          backgroundColor: color,
          transform: [{ rotate: '-35deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: size * 0.14,
          bottom: size * 0.18,
          width: node,
          height: node,
          borderRadius: node,
          borderWidth: 1.6,
          borderColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: size * 0.14,
          top: size * 0.18,
          width: node,
          height: node,
          borderRadius: node,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

export function DotsGridIcon({ size = 17, color = '#0F172A' }: IconProps) {
  const dot = Math.max(2.2, size * 0.14);
  const gap = Math.max(2.5, size * 0.16);
  return (
    <View style={[styles.box, { width: size, height: size, gap }]}>
      {[0, 1, 2].map((row) => (
        <View key={row} style={{ flexDirection: 'row', gap }}>
          {[0, 1, 2].map((col) => (
            <View key={col} style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: color }} />
          ))}
        </View>
      ))}
    </View>
  );
}

export function ScenesIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.78,
          height: size * 0.56,
          borderRadius: 3,
          borderWidth: 1.6,
          borderColor: color,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <View style={{ width: size * 0.36, height: 1.6, borderRadius: 1, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function TrashIcon({ size = 16, color = '#DC2626' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View style={{ width: size * 0.68, height: 1.6, borderRadius: 1, backgroundColor: color, marginBottom: 1.5 }} />
      <View
        style={{
          width: size * 0.52,
          height: size * 0.56,
          borderLeftWidth: 1.6,
          borderRightWidth: 1.6,
          borderBottomWidth: 1.6,
          borderColor: color,
          borderBottomLeftRadius: 2.5,
          borderBottomRightRadius: 2.5,
        }}
      />
    </View>
  );
}

export function DuplicateIcon({ size = 16, color = '#0F172A' }: IconProps) {
  const sq = size * 0.52;
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          position: 'absolute',
          top: size * 0.14,
          left: size * 0.14,
          width: sq,
          height: sq,
          borderRadius: 2.5,
          borderWidth: 1.5,
          borderColor: color,
          opacity: 0.55,
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: size * 0.14,
          right: size * 0.14,
          width: sq,
          height: sq,
          borderRadius: 2.5,
          borderWidth: 1.5,
          borderColor: color,
        }}
      />
    </View>
  );
}

export function LockIcon({ size = 16, color = '#0F172A', locked = true }: IconProps & { readonly locked?: boolean }) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.38,
          height: size * 0.28,
          borderTopWidth: 1.6,
          borderLeftWidth: 1.6,
          borderRightWidth: 1.6,
          borderColor: color,
          borderTopLeftRadius: size * 0.19,
          borderTopRightRadius: size * 0.19,
          marginBottom: -1,
          transform: locked ? [] : [{ translateX: size * 0.12 }],
        }}
      />
      <View
        style={{
          width: size * 0.6,
          height: size * 0.44,
          borderRadius: 2.5,
          borderWidth: 1.6,
          borderColor: color,
        }}
      />
    </View>
  );
}

export function EraserIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.62,
          height: size * 0.42,
          borderRadius: 3,
          borderWidth: 1.6,
          borderColor: color,
          transform: [{ rotate: '-32deg' }],
          overflow: 'hidden',
          flexDirection: 'row',
        }}
      >
        <View style={{ width: '42%', height: '100%', backgroundColor: color, opacity: 0.28 }} />
      </View>
    </View>
  );
}

export function ShapeGlyphIcon({ kind, size = 26, color = '#2563EB' }: {
  readonly kind: BoardShapeKind;
  readonly size?: number;
  readonly color?: string;
}) {
  const fill = `${color}22`;
  if (kind === 'rect') {
    return (
      <View style={[styles.box, { width: size, height: size }]}>
        <View style={{ width: size * 0.8, height: size * 0.62, borderWidth: 1.8, borderColor: color, backgroundColor: fill }} />
      </View>
    );
  }
  if (kind === 'rounded-rect') {
    return (
      <View style={[styles.box, { width: size, height: size }]}>
        <View style={{ width: size * 0.8, height: size * 0.62, borderRadius: 6, borderWidth: 1.8, borderColor: color, backgroundColor: fill }} />
      </View>
    );
  }
  if (kind === 'ellipse') {
    return (
      <View style={[styles.box, { width: size, height: size }]}>
        <View style={{ width: size * 0.78, height: size * 0.78, borderRadius: size * 0.39, borderWidth: 1.8, borderColor: color, backgroundColor: fill }} />
      </View>
    );
  }
  if (kind === 'diamond') {
    return (
      <View style={[styles.box, { width: size, height: size }]}>
        <View style={{ width: size * 0.56, height: size * 0.56, borderWidth: 1.8, borderColor: color, backgroundColor: fill, transform: [{ rotate: '45deg' }] }} />
      </View>
    );
  }
  if (kind === 'parallelogram') {
    return (
      <View style={[styles.box, { width: size, height: size }]}>
        <View style={{ width: size * 0.74, height: size * 0.52, borderWidth: 1.8, borderColor: color, backgroundColor: fill, transform: [{ skewX: '-16deg' }] }} />
      </View>
    );
  }
  if (kind === 'cylinder') {
    return (
      <View style={[styles.box, { width: size, height: size }]}>
        <View style={{ width: size * 0.64, height: size * 0.74, borderRadius: size * 0.24, borderWidth: 1.8, borderColor: color, backgroundColor: fill }}>
          <View style={{ width: '100%', height: size * 0.22, borderBottomWidth: 1.5, borderBottomColor: color, borderRadius: size * 0.2 }} />
        </View>
      </View>
    );
  }
  if (kind === 'octagon') {
    const w = size * 0.78;
    const edge = w * 0.44;
    return (
      <View style={[styles.box, { width: size, height: size }]}>
        <View style={{ position: 'absolute', width: w * 0.92, height: w * 0.92, borderRadius: w * 0.28, backgroundColor: fill }} />
        {(['0deg', '45deg', '90deg', '135deg'] as const).map((deg) => (
          <View
            key={deg}
            style={{
              position: 'absolute',
              width: edge,
              height: w,
              borderTopWidth: 1.8,
              borderBottomWidth: 1.8,
              borderColor: color,
              transform: [{ rotate: deg }],
            }}
          />
        ))}
      </View>
    );
  }
  const symbolMap: Readonly<Partial<Record<BoardShapeKind, string>>> = {
    triangle: '△',
    hexagon: '⬡',
    star: '★',
    'arrow-right': '➔',
    'arrow-left': '⬅',
    'arrow-double': '⇄',
    callout: '💬',
    cloud: '☁',
    pentagon: '⬠',
    'speech-round': '🗨',
    'document-wave': '▤',
  };
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <Text style={{ fontSize: size * 0.72, color, fontWeight: '700' }}>{symbolMap[kind] ?? '▢'}</Text>
    </View>
  );
}

export function EyeIcon({ size = 16, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.88,
          height: size * 0.54,
          borderRadius: size * 0.44,
          borderWidth: 1.6,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: size * 0.28, height: size * 0.28, borderRadius: size * 0.14, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function ColorWheelIcon({ size = 20 }: IconProps) {
  const half = size * 0.5;
  return (
    <View style={[styles.box, { width: size, height: size, borderRadius: half, overflow: 'hidden' }]}>
      <View style={{ position: 'absolute', top: 0, left: 0, width: half, height: half, backgroundColor: '#FF3B30' }} />
      <View style={{ position: 'absolute', top: 0, right: 0, width: half, height: half, backgroundColor: '#FFCC00' }} />
      <View style={{ position: 'absolute', bottom: 0, left: 0, width: half, height: half, backgroundColor: '#007AFF' }} />
      <View style={{ position: 'absolute', bottom: 0, right: 0, width: half, height: half, backgroundColor: '#34C759' }} />
      <View style={{ width: size * 0.34, height: size * 0.34, borderRadius: size * 0.17, backgroundColor: '#FFFFFF' }} />
    </View>
  );
}

export function TableIcon({ size = 20, color = '#0F172A' }: IconProps) {
  const w = size * 0.78;
  const h = size * 0.66;
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: w,
          height: h,
          borderRadius: 3,
          borderWidth: 1.6,
          borderColor: color,
          overflow: 'hidden',
        }}
      >
        <View style={{ width: '100%', height: h * 0.32, backgroundColor: `${color}28`, borderBottomWidth: 1.3, borderBottomColor: color }} />
        <View style={{ position: 'absolute', left: w * 0.34, top: 0, bottom: 0, width: 1.2, backgroundColor: color }} />
        <View style={{ position: 'absolute', left: w * 0.66, top: 0, bottom: 0, width: 1.2, backgroundColor: color }} />
        <View style={{ position: 'absolute', left: 0, right: 0, top: h * 0.65, height: 1.2, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function RulerIcon({ size = 18, color = '#0F172A' }: IconProps) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <View
        style={{
          width: size * 0.86,
          height: size * 0.38,
          borderRadius: 2.5,
          borderWidth: 1.5,
          borderColor: color,
          transform: [{ rotate: '-35deg' }],
          flexDirection: 'row',
          alignItems: 'flex-start',
          justifyContent: 'space-evenly',
          paddingTop: 1,
        }}
      >
        <View style={{ width: 1.2, height: size * 0.14, backgroundColor: color }} />
        <View style={{ width: 1.2, height: size * 0.1, backgroundColor: color }} />
        <View style={{ width: 1.2, height: size * 0.14, backgroundColor: color }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowGap2: {
    flexDirection: 'row',
    gap: 2.5,
  },
});
