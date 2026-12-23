/*
 * VoiceOsNotch - the exact VoiceOS notch surface.
 *
 * This is a faithful reconstruction of VoiceOS 0.1.40's `AgentNotch` surface
 * (bundle `out/renderer/assets/index-BKi3REhQ.js`, render root at ~270831-272715)
 * with every agent/backend concern stripped out. It owns ONLY the notch chrome:
 *
 *   - the surface box + its silhouette clip-path (`geometry.ts`)
 *   - the opaque veil layer that traces the silhouette
 *   - the top band with its left orb / right controls slots
 *   - the cloud-sphere orb and the morphing waveform
 *   - the expanded body slot (any Kestrel content)
 *   - the recording time-limit warning
 *   - the exact stylesheet (`getVoiceOsNotchStyleSheet`) and transition clocks
 *
 * It talks to no IPC, no network, and no store. Every visual value is the one
 * VoiceOS ships. The on-screen result on Windows is identical to VoiceOS's
 * renderer-drawn path, because on Windows VoiceOS also falls back to the
 * renderer (its native Liquid Glass material is macOS-only) - see
 * `getAgentNotchMotionOwner` (bundle 265816), which returns "renderer" whenever
 * the native material is unavailable.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from "react";
import {
  EXPANDED_SURFACE_CONTENT_BOTTOM_INSET_PX,
  EXPANDED_SURFACE_CONTENT_INSET_PX,
  EXPANDED_SURFACE_CONTENT_TOP_INSET_PX,
  NOTCH_AGENT_ORB_SIZE_PX,
  NOTCH_BAND_EDGE_INSET_PX,
  NOTCH_BAND_SIDE_SLOT_HEIGHT_PX,
  NOTCH_BAND_SIDE_SLOT_WIDTH_PX,
  NOTCH_COLLAPSED_WIDTH_PX,
  NOTCH_COMPACT_BAND_WIDTH_PX,
  NOTCH_EXPANDED_BODY_WIDTH_PX,
  NOTCH_HOVER_AFFORDANCE_GROW_PX,
  NOTCH_HOVER_AFFORDANCE_WIDEN_PX,
  NOTCH_IDLE_CONTENT_HEIGHT_PX,
  NOTCH_IDLE_REST_HEIGHT_PX,
  NOTCH_IDLE_WIDTH_PX,
  NOTCH_RECORDING_BAND_HEIGHT_PX,
  NOTCH_TOP_BAND_HEIGHT_PX,
  agentNotchSurfaceMaxHeight,
  getAgentNotchSurfaceShadow,
  getNotchSilhouetteGeometry,
  getNotchSilhouetteRadii,
  getNotchSizeTransition,
  getNotchTransitionTiming,
  rgbaWithAlpha,
  buildNotchClipPath
} from "./geometry";
import { getVoiceOsNotchStyleSheet } from "./voiceos-notch-styles";
import {
  AgentThinkingOrb,
  MorphingOrbWaveform,
  VoiceVolumePulse
} from "./orb";
import {
  AGENT_RECORDING_TIME_LIMIT_WARNING_HEIGHT_PX
} from "./sound";
import { getAgentVoiceCustomIcon, getAgentVoiceOptionById } from "./voices";
import { AgentActivityFooter } from "./AgentActivitySteps";
import {
  ShotPreviewBoundsContext,
  ShotPreviewExtentContext,
  ShotPreviewInteractiveRectContext,
  type ShotPreviewInteractiveRect
} from "./markdown";
import type { NotchActivityStep } from "../../../shared/types";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export type VoiceOsNotchMode =
  | "hidden"
  | "idle"
  | "listening"
  | "thinking"
  | "responding"
  | "error";

export interface VoiceOsNotchProps {
  /** High-level surface state, mapped from Kestrel's NotchPhase. */
  mode: VoiceOsNotchMode;
  /** Whether the surface is grown to its expanded body. */
  expanded?: boolean;
  /** Pointer is over the resting sliver (drives the hover affordance). */
  hovered?: boolean;
  /** Hide the visual resting notch at idle while keeping its click target active. */
  collapsedNotchHidden?: boolean;
  /** Live microphone level 0..1, read by the waveform each frame. */
  volumeRef?: { current: number };
  /** Agent voice persona id (see `voices.ts`). */
  voiceId?: string;
  /** Agent voice enabled (drives the switch + mute icon). */
  agentVoiceEnabled?: boolean;
  /** The answer is being spoken aloud (drives the orb pulse). */
  speaking?: boolean;
  /** Show the right-side stop control (agent working / speaking). */
  showCancel?: boolean;
  onCancel?: () => void;
  /** Hands-free active listening lock-to-cancel control in right slot. */
  handsFree?: boolean;
  onCancelHandsFree?: () => void;
  /** Click on the resting sliver. */
  onActivate?: () => void;
  /** Toggle the agent voice from the right slot. */
  onToggleVoice?: () => void;
  /** Recording countdown seconds (20-minute cap). Null hides the warning. */
  remainingSeconds?: number | null;
  /**
   * Chrome pinned to the top band's right-hand slot while the surface is
   * collapsed (e.g. the held-hotkey selection indicator). Not rendered once
   * the surface is expanded.
   */
  bandAccessory?: ReactNode;
  /** Reports the rendered surface size so the host can set its hit region. */
  onGeometryChange?: (geometry: { width: number; height: number }) => void;
  /** Reports below-placed shot preview extent and pinned interactive rects without resizing the notch card. */
  onShotPreviewChange?: (state: {
    bottomPx: number | null;
    interactiveRects: ShotPreviewInteractiveRect[];
  }) => void;
  /** Live progress tags shown in thinking mode, oldest first. */
  activitySteps?: NotchActivityStep[];
  /** Whether the bottom composer footer is rendered (drives 8px vs 12px bottom inset). */
  hasBottomComposer?: boolean;
  /** The expanded body: any Kestrel content. */
  children?: ReactNode;
}

/** Agent voice muted glyph - AgentVoiceMutedIcon (bundle 268124-268150). */
function AgentVoiceMutedIcon({ size = 11 }: { size?: number }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.4 6.1h2.3l3.1-2.7v9.2L4.7 9.9H2.4V6.1z"
        fill="currentColor"
      />
      <path
        d="M10.4 6.4l3.2 3.2m0-3.2l-3.2 3.2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AgentVoiceUnmutedIcon({ size = 11 }: { size?: number }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.4 6.1h2.3l3.1-2.7v9.2L4.7 9.9H2.4V6.1z"
        fill="currentColor"
      />
      <path
        d="M10.6 5.8a3.4 3.4 0 0 1 0 4.4M12.4 4.2a5.7 5.7 0 0 1 0 7.6"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** AgentRecordingTimeLimitWarning - bundle 263801-263833. */
function AgentRecordingTimeLimitWarning({
  remainingSeconds
}: {
  remainingSeconds: number;
}): ReactNode {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      style={{
        height: AGENT_RECORDING_TIME_LIMIT_WARNING_HEIGHT_PX,
        flexShrink: 0,
        padding: "6px 14px",
        boxSizing: "border-box",
        textAlign: "center",
        color: "#fbbf24",
        fontSize: 12,
        lineHeight: "20px",
        fontWeight: 500,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
        pointerEvents: "none"
      }}
    >
      <span
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0
        }}
      >
        Recording has a 20 minute limit. It will end and send in one minute.
      </span>
      <span aria-hidden="true">
        {`20 min limit · sending in ${remainingSeconds}s`}
      </span>
    </div>
  );
}

export function VoiceOsNotch({
  mode,
  expanded = false,
  hovered = false,
  collapsedNotchHidden = false,
  volumeRef,
  voiceId,
  agentVoiceEnabled = true,
  speaking = false,
  showCancel = false,
  onCancel,
  handsFree = false,
  onCancelHandsFree,
  onActivate,
  onToggleVoice,
  remainingSeconds = null,
  bandAccessory,
  onGeometryChange,
  onShotPreviewChange,
  activitySteps = [],
  hasBottomComposer = false,
  children
}: VoiceOsNotchProps): ReactNode {
  const hasExpandedContent = Boolean(
    children && (Array.isArray(children) ? children.some(Boolean) : true)
  );
  const isHidden = mode === "hidden";
  const isIdle = mode === "idle";
  const isListening = mode === "listening";
  const isThinking = mode === "thinking";
  const isResponding = mode === "responding";
  const isError = mode === "error";
  const isExpanded = Boolean(
    expanded || (hasExpandedContent && (isError || isResponding))
  );

  /** Measured height of the expanded body, fed to the surface silhouette. */
  const [expandedContentHeight, setExpandedContentHeight] = useState(0);

  /*
   * Windows has no hardware notch, so `displayHasNotch` is false and every
   * scaled* value collapses to the base constant. `liquidGlassActive` is also
   * false (no native material), which is why the resting sliver uses the opaque
   * 4px height rather than the 5.5px glass height, and why the surface veil is
   * painted opaque #000. This is exactly what VoiceOS does on Windows.
   */
  const displayHasNotch = false;
  const liquidGlassActive = false;

  const isRestingIdleNotch = isIdle && !isExpanded;
  const isBareIdleSurface = isRestingIdleNotch && !displayHasNotch;
  const effectiveCollapsedNotchHidden = Boolean(
    collapsedNotchHidden && isRestingIdleNotch
  );

  const hoverWidenApplied =
    hovered && isIdle && !isExpanded && !effectiveCollapsedNotchHidden;
  const hoverGrowApplied = hoverWidenApplied;

  const bareIdleRestHeight = liquidGlassActive
    ? 5.5
    : NOTCH_IDLE_REST_HEIGHT_PX;

  const surfaceWidth = (() => {
    if (isHidden) return NOTCH_COLLAPSED_WIDTH_PX;
    if (isExpanded || isError || (hasExpandedContent && !isIdle))
      return NOTCH_EXPANDED_BODY_WIDTH_PX;
    if (isListening || isThinking || isResponding)
      return NOTCH_COMPACT_BAND_WIDTH_PX;
    // idle
    return NOTCH_IDLE_WIDTH_PX + (hoverWidenApplied ? NOTCH_HOVER_AFFORDANCE_WIDEN_PX : 0);
  })();

  const bandHeight = (() => {
    if (isExpanded) return NOTCH_TOP_BAND_HEIGHT_PX;
    if (isListening || isThinking || isResponding || isError)
      return NOTCH_RECORDING_BAND_HEIGHT_PX;
    const base = isBareIdleSurface ? bareIdleRestHeight : NOTCH_IDLE_CONTENT_HEIGHT_PX;
    return base + (hoverGrowApplied ? NOTCH_HOVER_AFFORDANCE_GROW_PX : 0);
  })();

  const showRecordingTimeLimitWarning =
    isListening && remainingSeconds !== null && remainingSeconds > 0;

  const surfaceMinHeight = (() => {
    if (isHidden) return NOTCH_TOP_BAND_HEIGHT_PX;
    if (showRecordingTimeLimitWarning)
      return NOTCH_RECORDING_BAND_HEIGHT_PX + AGENT_RECORDING_TIME_LIMIT_WARNING_HEIGHT_PX;
    if (isExpanded) return NOTCH_TOP_BAND_HEIGHT_PX;
    if (isListening || isThinking || isResponding || isError)
      return NOTCH_RECORDING_BAND_HEIGHT_PX;
    // idle
    const base = isBareIdleSurface
      ? bareIdleRestHeight
      : NOTCH_IDLE_CONTENT_HEIGHT_PX;
    return base + (hoverGrowApplied ? NOTCH_HOVER_AFFORDANCE_GROW_PX : 0);
  })();

  const availHeight =
    typeof window !== "undefined" && window.screen && typeof window.screen.availHeight === "number"
      ? window.screen.availHeight
      : 800;
  const notchViewportMaxHeight = agentNotchSurfaceMaxHeight(availHeight);

  const surfaceHeight = Math.min(
    Math.max(
      surfaceMinHeight + (isExpanded ? expandedContentHeight : 0),
      0
    ),
    notchViewportMaxHeight
  );

  const silhouette = getNotchSilhouetteGeometry(surfaceWidth, surfaceHeight);
  const visualSurfaceWidth = silhouette.visualWidth;
  const radii = getNotchSilhouetteRadii(visualSurfaceWidth, surfaceHeight);
  const clipPath = buildNotchClipPath(visualSurfaceWidth, surfaceHeight);

  const isActiveSurface = surfaceWidth > NOTCH_IDLE_WIDTH_PX;
  const surfaceShadow = getAgentNotchSurfaceShadow({
    collapsedNotchHidden: effectiveCollapsedNotchHidden,
    isBareIdleSurface,
    isActiveSurface
  });

  // On Windows the renderer owns motion, so the veil and box share the morph.
  const notchTransitionTiming = getNotchTransitionTiming(isExpanded, false);
  const rendererGeometryTransition = getNotchSizeTransition(
    notchTransitionTiming.durationMs,
    notchTransitionTiming.easing
  );
  const activeNotchSilhouetteTransition = `clip-path ${notchTransitionTiming.durationMs}ms ${notchTransitionTiming.easing}, -webkit-clip-path ${notchTransitionTiming.durationMs}ms ${notchTransitionTiming.easing}, opacity 0ms linear`;

  const agentVoice = getAgentVoiceOptionById(voiceId);
  const customIcon = voiceId ? getAgentVoiceCustomIcon(voiceId) : undefined;
  const glowColor = agentVoice.glowColor;
  /** VoiceOS pulses the orb while the agent is speaking (bundle ~253784). */
  const isSpeaking = isResponding || Boolean(speaking);
  const orbActive = isSpeaking;

  // deriveAgentNotchActivity (bundle 263841-263849): waveform > loading > orb.
  const indicator: "orb" | "waveform" | "loading" = isListening
    ? "waveform"
    : isThinking
      ? "loading"
      : "orb";
  // Match VoiceOS: hover affordance grows the resting pill without revealing the orb.
  const showLeftOrb =
    !effectiveCollapsedNotchHidden && (!isIdle || isExpanded);
  const canToggleAgentVoice = Boolean(
    onToggleVoice && isExpanded && showLeftOrb && indicator === "orb"
  );

  const previousHoveredRef = useRef(false);
  useEffect(() => {
    previousHoveredRef.current = hovered;
  }, [hovered]);

  const expandedBottomInsetPx = hasBottomComposer
    ? EXPANDED_SURFACE_CONTENT_BOTTOM_INSET_PX
    : EXPANDED_SURFACE_CONTENT_INSET_PX;

  /*
   * Expanded-body measurement. VoiceOS measures the laid-out body and feeds its
   * height to the surface silhouette (bundle `expandedContentTargetHeight`,
   * ~270254-270336). We do the same: observe the inner content column, whose
   * height is `auto` and therefore independent of the surface height (no
   * feedback loop), then add the column's own vertical padding back in.
   */
  const expandedBodyContentRef = useRef<HTMLDivElement | null>(null);
  const onShotPreviewChangeRef = useRef(onShotPreviewChange);
  onShotPreviewChangeRef.current = onShotPreviewChange;
  const shotPreviewExtentsRef = useRef<Map<string, number>>(new Map());
  const shotPreviewRectsRef = useRef<Map<string, ShotPreviewInteractiveRect>>(
    new Map()
  );
  const lastShotPreviewSummaryRef = useRef<{
    bottomPx: number | null;
    interactiveRects: ShotPreviewInteractiveRect[];
  }>({ bottomPx: null, interactiveRects: [] });

  const emitShotPreviewChange = useCallback((): void => {
    let bottomPx: number | null = null;
    for (const value of shotPreviewExtentsRef.current.values()) {
      if (bottomPx === null || value > bottomPx) bottomPx = value;
    }
    const interactiveRects = Array.from(shotPreviewRectsRef.current.values());
    const prev = lastShotPreviewSummaryRef.current;
    const sameRects =
      prev.interactiveRects.length === interactiveRects.length &&
      prev.interactiveRects.every(
        (r, index) =>
          r.left === interactiveRects[index].left &&
          r.top === interactiveRects[index].top &&
          r.width === interactiveRects[index].width &&
          r.height === interactiveRects[index].height
      );
    if (prev.bottomPx === bottomPx && sameRects) return;
    const next = { bottomPx, interactiveRects };
    lastShotPreviewSummaryRef.current = next;
    onShotPreviewChangeRef.current?.(next);
  }, []);

  const reportShotPreviewExtent = useCallback(
    (id: string, bottomPx: number | null): void => {
      if (bottomPx !== null && Number.isFinite(bottomPx) && bottomPx > 0) {
        shotPreviewExtentsRef.current.set(id, Math.ceil(bottomPx));
      } else {
        shotPreviewExtentsRef.current.delete(id);
      }
      emitShotPreviewChange();
    },
    [emitShotPreviewChange]
  );

  const reportShotPreviewInteractiveRect = useCallback(
    (id: string, rect: ShotPreviewInteractiveRect | null): void => {
      if (rect && rect.width > 0 && rect.height > 0) {
        shotPreviewRectsRef.current.set(id, rect);
      } else {
        shotPreviewRectsRef.current.delete(id);
      }
      emitShotPreviewChange();
    },
    [emitShotPreviewChange]
  );

  const getShotPreviewBounds = useCallback(() => {
    const rect = expandedBodyContentRef.current?.getBoundingClientRect();
    return rect
      ? {
          left: rect.left,
          right: rect.right,
          bottom: notchViewportMaxHeight - EXPANDED_SURFACE_CONTENT_INSET_PX
        }
      : null;
  }, [notchViewportMaxHeight]);

  useIsomorphicLayoutEffect(() => {
    const node = expandedBodyContentRef.current;
    const measure = (): void => {
      if (!node) {
        setExpandedContentHeight(0);
        return;
      }
      const rectHeight = node.getBoundingClientRect().height;
      const measuredHeight =
        typeof rectHeight === "number" && Number.isFinite(rectHeight)
          ? Math.ceil(rectHeight)
          : 0;
      setExpandedContentHeight(
        measuredHeight +
          EXPANDED_SURFACE_CONTENT_TOP_INSET_PX +
          expandedBottomInsetPx
      );
    };
    measure();
    if (!node) return;
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [isExpanded, mode, expanded, expandedBottomInsetPx, activitySteps, children]);

  useEffect(() => {
    onGeometryChange?.({ width: visualSurfaceWidth, height: surfaceHeight });
  }, [onGeometryChange, visualSurfaceWidth, surfaceHeight]);

  const surfaceStyle: CSSProperties = {
    position: "absolute",
    top: 0,
    left: "50%",
    transform: "translateX(-50%)",
    width: `${visualSurfaceWidth}px`,
    height: `${surfaceHeight}px`,
    maxHeight: `${notchViewportMaxHeight}px`,
    color: "rgba(255,255,255,0.92)",
    pointerEvents: "auto",
    animation: "agent-notch-fade-in 160ms ease-out",
    transition: rendererGeometryTransition,
    overflow: "visible"
  };

  const contentStyle: CSSProperties = {
    position: "relative",
    zIndex: 1,
    width: `${surfaceWidth}px`,
    height: `${surfaceHeight}px`,
    maxHeight: `${notchViewportMaxHeight}px`,
    margin: "0 auto",
    display: "flex",
    flexDirection: "column",
    borderBottomLeftRadius: `${radii.x}px ${radii.y}px`,
    borderBottomRightRadius: `${radii.x}px ${radii.y}px`,
    background: undefined,
    transition: rendererGeometryTransition,
    overflow: "hidden"
  };

  const bandStyle: CSSProperties = {
    position: "relative",
    height: `${bandHeight}px`,
    display: "flex",
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: NOTCH_BAND_EDGE_INSET_PX,
    paddingRight: NOTCH_BAND_EDGE_INSET_PX,
    paddingBottom: 0,
    boxSizing: "border-box",
    gap: 10,
    flexShrink: 0,
    transition: rendererGeometryTransition
  };

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none"
      }}
    >
      <style>
        {getVoiceOsNotchStyleSheet(
          notchTransitionTiming.durationMs,
          notchTransitionTiming.easing
        )}
      </style>
      <div
        data-agent-notch-geometry-key={`${surfaceWidth}|${visualSurfaceWidth}|${surfaceHeight}|${bandHeight}`}
        onClick={
          isIdle && !isExpanded && onActivate
            ? () => {
                onActivate();
              }
            : undefined
        }
        style={surfaceStyle}
      >
        {/* Shadow layer + opaque veil, clipped to the silhouette. */}
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            filter: surfaceShadow,
            transition: rendererGeometryTransition,
            willChange: "filter"
          }}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: effectiveCollapsedNotchHidden ? "transparent" : "#000",
              opacity: effectiveCollapsedNotchHidden ? 0 : 1,
              boxShadow: "none",
              clipPath,
              WebkitClipPath: clipPath,
              transition: activeNotchSilhouetteTransition,
              willChange: "opacity"
            }}
          />
        </div>

        <div
          data-popover-boundary
          data-popover-inset-top={bandHeight}
          data-popover-inset-bottom={radii.y}
          className={isExpanded ? "agent-notch-content-focus-layer" : undefined}
          style={contentStyle}
        >
          {/* ---- Top band ---- */}
          <div style={bandStyle}>
            {/* Right controls slot (first child in a row-reverse band). */}
            <div
              style={{
                position: "relative",
                width: NOTCH_BAND_SIDE_SLOT_WIDTH_PX,
                height: NOTCH_BAND_SIDE_SLOT_HEIGHT_PX,
                flexShrink: 0,
                transition: "opacity 180ms ease",
                pointerEvents: "none"
              }}
            >
              {showCancel && (
                <button
                  type="button"
                  className="agent-notch-request-cancel"
                  aria-label="Stop"
                  aria-keyshortcuts="Escape"
                  title="Escape to stop"
                  data-agent-notch-skip-focus
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onCancel?.();
                  }}
                  style={{
                    right: 0,
                    opacity: 1,
                    pointerEvents: "auto"
                  }}
                >
                  <svg
                    width="8"
                    height="8"
                    viewBox="0 0 10 10"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <rect width="10" height="10" rx="2" />
                  </svg>
                  <span
                    className="agent-notch-request-cancel-tooltip"
                    aria-hidden="true"
                  >
                    esc
                  </span>
                </button>
              )}
              {!showCancel && isListening && handsFree && (
                <button
                  type="button"
                  className="agent-notch-hands-free-cancel group/recording-cancel"
                  aria-label="Cancel hands-free recording"
                  title="Cancel hands-free recording"
                  data-agent-notch-skip-focus
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onCancelHandsFree?.();
                  }}
                >
                  <svg
                    className="agent-notch-hands-free-cancel-lock"
                    width="14"
                    height="18"
                    viewBox="0 0 14 18"
                    fill="none"
                    aria-hidden="true"
                  >
                    <rect x="1" y="7.5" width="12" height="9.5" rx="2" fill="#ffffff" />
                    <path
                      d="M3.5 7.5V5a3.5 3.5 0 0 1 7 0v2.5"
                      stroke="#ffffff"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                    <circle cx="7" cy="11.6" r="1.5" fill="#1c1c1e" />
                    <rect x="6.25" y="11.6" width="1.5" height="3" rx="0.75" fill="#1c1c1e" />
                  </svg>
                  <svg
                    className="agent-notch-hands-free-cancel-close"
                    width="14"
                    height="18"
                    viewBox="0 0 14 18"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="m3 5 8 8M11 5l-8 8"
                      stroke="white"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
              {!isExpanded && bandAccessory && (
                <div
                  style={{
                    position: "absolute",
                    right: isListening && handsFree ? 26 : 0,
                    top: "50%",
                    transform: "translateY(-50%)",
                    display: "flex",
                    alignItems: "center",
                    pointerEvents: "none"
                  }}
                >
                  {bandAccessory}
                </div>
              )}
            </div>

            {/* Centre spacer. */}
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                minWidth: 0
              }}
            />

            {/* Left slot placeholder. */}
            <div
              style={{
                width: NOTCH_BAND_SIDE_SLOT_WIDTH_PX,
                height: NOTCH_BAND_SIDE_SLOT_HEIGHT_PX,
                flexShrink: 0
              }}
            />

            {/* Orb / waveform / loading, pinned to the left edge. */}
            <div
              className="agent-notch-voice-control"
              data-agent-notch-skip-focus
              data-enabled={canToggleAgentVoice ? true : undefined}
              style={{
                position: "absolute",
                left: 9,
                top: "50%",
                transform: "translateY(-50%)",
                width: 28,
                height: 28,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "rgba(255,255,255,0.95)",
                opacity: showLeftOrb ? 1 : 0,
                pointerEvents: canToggleAgentVoice ? "auto" : "none",
                cursor: canToggleAgentVoice ? "pointer" : "default",
                transition: "opacity 260ms ease, transform 120ms ease",
                zIndex: 3
              }}
            >
              <button
                type="button"
                className="agent-notch-voice-toggle-button"
                disabled={!canToggleAgentVoice}
                aria-hidden={!canToggleAgentVoice}
                aria-label={
                  agentVoiceEnabled ? "Mute agent voice" : "Unmute agent voice"
                }
                aria-pressed={!agentVoiceEnabled}
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={canToggleAgentVoice ? onToggleVoice : undefined}
              >
                <div
                  style={{
                    position: "relative",
                    width: NOTCH_AGENT_ORB_SIZE_PX,
                    height: NOTCH_AGENT_ORB_SIZE_PX,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center"
                  }}
                >
                  {/* Voice-reactive glow halo. */}
                  <div
                    style={{
                      position: "absolute",
                      inset: orbActive ? -10 : -9,
                      borderRadius: "50%",
                      background: `radial-gradient(circle at center, ${rgbaWithAlpha(
                        glowColor,
                        orbActive ? 0.28 : 0.2
                      )} 0%, ${rgbaWithAlpha(
                        glowColor,
                        orbActive ? 0.16 : 0.11
                      )} 30%, ${rgbaWithAlpha(
                        glowColor,
                        orbActive ? 0.07 : 0.04
                      )} 55%, transparent 78%)`,
                      filter: `blur(${orbActive ? 4 : 3}px)`,
                      opacity: indicator === "orb" && orbActive ? 1 : 0,
                      animation:
                        indicator === "orb" && orbActive
                          ? "agent-notch-voice-avatar-pulse-speaking 2.6s ease-in-out infinite"
                          : "none",
                      transition: "opacity 180ms ease",
                      pointerEvents: "none"
                    }}
                  />
                  <MorphingOrbWaveform
                    mode={indicator}
                    size={NOTCH_AGENT_ORB_SIZE_PX}
                    waveColor="#ffffff"
                    orbColor={glowColor}
                    volumeRef={volumeRef}
                    orbContent={
                      <VoiceVolumePulse
                        volumeRef={volumeRef ?? { current: 0 }}
                        active={orbActive}
                        isSpeaking={isSpeaking}
                      >
                        <AgentThinkingOrb
                          size={NOTCH_AGENT_ORB_SIZE_PX}
                          animation="none"
                          cloudTone={agentVoice.cloudTone}
                          customIcon={customIcon}
                          mode={mode}
                          isSpeaking={isSpeaking}
                          volumeRef={volumeRef}
                        />
                      </VoiceVolumePulse>
                    }
                  />
                </div>
              </button>
              {canToggleAgentVoice && (
                <button
                  type="button"
                  role="switch"
                  className="agent-notch-voice-switch"
                  aria-label="Agent voice"
                  aria-checked={agentVoiceEnabled}
                  disabled={!canToggleAgentVoice}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={onToggleVoice}
                >
                  <span className="agent-notch-voice-switch-thumb">
                    {agentVoiceEnabled ? (
                      <AgentVoiceUnmutedIcon size={11} />
                    ) : (
                      <AgentVoiceMutedIcon size={11} />
                    )}
                  </span>
                </button>
              )}
            </div>
          </div>

          {showRecordingTimeLimitWarning && (
            <AgentRecordingTimeLimitWarning
              remainingSeconds={remainingSeconds ?? 0}
            />
          )}

          {/* ---- Expanded body ---- */}
          <div
            data-agent-notch-skip-focus="true"
            style={{
              boxSizing: "border-box",
              height: isExpanded ? `${expandedContentHeight}px` : undefined,
              padding: `${EXPANDED_SURFACE_CONTENT_TOP_INSET_PX}px ${EXPANDED_SURFACE_CONTENT_INSET_PX}px ${expandedBottomInsetPx}px`,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              opacity: isExpanded ? 1 : 0,
              transform: isExpanded ? "translateY(0)" : "translateY(-4px)",
              overflowX: "hidden",
              overflowY: isExpanded ? "auto" : "hidden",
              minHeight: 0,
              pointerEvents: isExpanded ? "auto" : "none",
              transition: `opacity ${notchTransitionTiming.durationMs}ms ${notchTransitionTiming.easing}, transform ${notchTransitionTiming.durationMs}ms ${notchTransitionTiming.easing}`
            }}
          >
            <div
              ref={expandedBodyContentRef}
              style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                flexShrink: 0,
                gap: EXPANDED_SURFACE_CONTENT_INSET_PX,
                width: `${Math.min(
                  surfaceWidth - EXPANDED_SURFACE_CONTENT_INSET_PX * 2,
                  NOTCH_EXPANDED_BODY_WIDTH_PX - EXPANDED_SURFACE_CONTENT_INSET_PX * 2
                )}px`,
                maxWidth: "100%"
              }}
            >
              <ShotPreviewBoundsContext.Provider value={getShotPreviewBounds}>
                <ShotPreviewExtentContext.Provider value={reportShotPreviewExtent}>
                  <ShotPreviewInteractiveRectContext.Provider
                    value={reportShotPreviewInteractiveRect}
                  >
                    {children}
                  </ShotPreviewInteractiveRectContext.Provider>
                </ShotPreviewExtentContext.Provider>
              </ShotPreviewBoundsContext.Provider>
              {isThinking && activitySteps.length > 0 && (
                <AgentActivityFooter steps={activitySteps} />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default VoiceOsNotch;
