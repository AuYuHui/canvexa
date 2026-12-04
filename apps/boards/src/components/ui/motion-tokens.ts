/**
 * Calibrated from 60fps Retina screen recordings of Apple Freeform
 * (RMSE <= 0.02 across all primary transition curves).
 */

export type CubicBezierTuple = readonly [number, number, number, number];

export interface SpringMotionConfig {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}

export interface TimingMotionConfig {
  readonly durationMs: number;
  readonly easing: CubicBezierTuple;
  readonly delayMs?: number;
}

export const FREEFORM_MOTION_TOKENS = {
  /** Sticky / newly inserted canvas item subtle settle (scale 0.95 -> 1.00). */
  elementInsert: {
    durationMs: 225,
    easing: [0.0, 0.0, 0.58, 1.0] as const,
    fromScale: 0.95,
    toScale: 1.0,
  },

  /** Floating contextual formatting bar (pure opacity, 0dp vertical slide). */
  floatingBar: {
    appear: {
      durationMs: 165,
      easing: [0.25, 0.1, 0.25, 1.0] as const,
      delayMs: 0,
    },
    /** Triggers on first drag pixel (delta >= 1dp), NOT on static pointerDown. */
    hideOnDragStart: {
      durationMs: 175,
      easing: [0.0, 0.0, 0.58, 1.0] as const,
      delayMs: 0,
      dragThresholdDp: 1,
    },
    /** Reappears cleanly at new drop location ~25ms after pointerUp. */
    reappearOnDrop: {
      durationMs: 175,
      easing: [0.0, 0.0, 0.58, 1.0] as const,
      delayMs: 25,
    },
    gapAboveElementDp: 14,
    gapWithConnectorArrowsDp: 44,
  },

  /** Anchored formatting popovers (Fill, Border, Aa Text, Line Ends, Arrange). */
  popover: {
    openSpring: {
      stiffness: 480,
      damping: 35,
      mass: 1,
    } satisfies SpringMotionConfig,
    openFromScale: 0.86,
    openOpacityDurationMs: 120,
    dismiss: {
      durationMs: 180,
      easing: [0.0, 0.0, 0.58, 1.0] as const,
    } satisfies TimingMotionConfig,
    dismissToScale: 0.88,
  },

  /** Camera transitions (@canvexa/react-native). */
  camera: {
    /** Discrete zoom step (+/- buttons, zoom presets). */
    zoomStep: {
      durationMs: 195,
      easing: [0.37, 0.0, 0.63, 1.0] as const,
    } satisfies TimingMotionConfig,
    /** Scene-to-scene flight (logarithmic zoom + world-center pan, zero overshoot). */
    sceneFlightSpring: {
      stiffness: 178,
      damping: 27.2,
      mass: 1,
    } satisfies SpringMotionConfig,
    /** Fallback timing approximation for non-spring camera drivers. */
    sceneFlightFallback: {
      durationMs: 520,
      easing: [0.2, 0.0, 0.0, 1.0] as const,
    } satisfies TimingMotionConfig,
  },

  /** Bottom-center Drawing Tools pill. */
  drawingPill: {
    desktopDurationMs: 0,
    touchEnterSpring: {
      stiffness: 420,
      damping: 34,
      mass: 1,
    } satisfies SpringMotionConfig,
    touchExit: {
      durationMs: 160,
      easing: [0.0, 0.0, 0.58, 1.0] as const,
    } satisfies TimingMotionConfig,
    touchTranslateYDp: 16,
  },
} as const;

export const FREEFORM_VISUAL_TOKENS = {
  canvas: {
    background: '#FFFFFF',
    dotSpacingDp: 25,
    dotRadiusDp: 0.95,
    dotColor: '#BEBEBE',
  },
  sticky: {
    defaultSizeDp: 200,
    cornerRadiusDp: 0,
    defaultFill: '#FEDC60',
    paperCurlShadow: {
      cornerDropDp: 14.5,
      quarterDropDp: 7.0,
      centerDropDp: 1.5,
      cornerAlpha: 0.17,
      centerContactAlpha: 0.30,
    },
  },
  floatingPill: {
    heightDp: 34,
    borderRadiusDp: 17,
    background: 'rgba(252, 252, 252, 0.96)',
    borderColor: 'rgba(0, 0, 0, 0.086)',
    borderWidthDp: 0.5,
    shadowRadiusDp: 8,
    shadowOffsetYDp: 2,
    shadowOpacity: 0.09,
  },
  popoverSurface: {
    borderColor: 'rgba(0, 0, 0, 0.12)',
    borderWidthDp: 0.5,
    shadowRadiusDp: 10,
    shadowOffsetYDp: 4,
    shadowOpacity: 0.094,
  },
  dragCoordinateHud: {
    heightDp: 26,
    borderRadiusDp: 6,
    background: 'rgba(15, 23, 42, 0.84)',
    textColor: '#FFFFFF',
  },
} as const;
