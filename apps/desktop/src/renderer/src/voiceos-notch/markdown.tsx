/*
 * VoiceOS notch answer + prompt typography - VERBATIM PORT.
 *
 * Source: VoiceOS 0.1.40 `out/renderer/assets/index-BKi3REhQ.js`
 *   - markdownComponents$1   @ 171781-172155  (the shared markdown component set)
 *   - NOTCH_MARKDOWN_COMPONENTS @ 186082-186085 (same set + NotchMarkdownTable)
 *   - NotchAnswerReveal      @ 186086-186108
 *   - ResponseScroll inline style @ 259090-259125
 *   - .agent-notch-prompt-markdown CSS @ 265415-265540 (in voiceos-notch-styles.ts)
 *
 * Every inline style below is copied from `markdownComponents$1` so the answer
 * renders with the exact same type scale, spacing and code/table chrome as the
 * VoiceOS notch. VoiceOS renders through `react-markdown` + `remark-gfm`; Kestrel
 * has no markdown dependency, so this module provides a small, self-contained
 * Markdown renderer that targets the same component surface (headings,
 * paragraphs, lists, blockquotes, fenced/inline code, links, rules, tables)
 * and drives it with those identical styles.
 *
 * It is presentation only: no IPC, no network, no state.
 */

import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DependencyList,
  type ReactNode,
  type RefObject
} from "react";
import { createPortal } from "react-dom";
import { getKeyDisplay } from "../features/profile/KeyTile";
import { detectShortcutPlatform } from "../features/profile/shortcut-keys";
import {
  AGENT_NOTCH_WINDOW_MAX_HEIGHT_PX,
  AGENT_NOTCH_WINDOW_SHADOW_GUTTER_Y_PX
} from "./geometry";

/* ---- Exact inline styles from markdownComponents$1 (171781-172155). ---- */

const P_STYLE: CSSProperties = { margin: "0 0 0.75em 0", lineHeight: 1.6 };
const H1_STYLE: CSSProperties = {
  fontSize: "1.3em",
  fontWeight: 700,
  margin: "1em 0 0.5em 0",
  color: "rgba(255, 255, 255, 0.95)",
  lineHeight: 1.35
};
const H2_STYLE: CSSProperties = {
  fontSize: "1.2em",
  fontWeight: 650,
  margin: "0.9em 0 0.4em 0",
  color: "rgba(255, 255, 255, 0.93)",
  lineHeight: 1.35
};
const H3_STYLE: CSSProperties = {
  fontSize: "1.1em",
  fontWeight: 600,
  margin: "0.8em 0 0.35em 0",
  color: "rgba(255, 255, 255, 0.9)",
  lineHeight: 1.4
};
const UL_STYLE: CSSProperties = {
  margin: "0.5em 0",
  paddingLeft: "1.4em",
  listStyleType: "disc"
};
const OL_STYLE: CSSProperties = {
  margin: "0.5em 0",
  paddingLeft: "1.4em",
  listStyleType: "decimal"
};
const LI_STYLE: CSSProperties = {
  margin: "0.5em 0",
  lineHeight: 1.7,
  color: "rgba(255, 255, 255, 0.85)"
};
const STRONG_STYLE: CSSProperties = {
  fontWeight: 650,
  color: "rgba(255, 255, 255, 0.95)"
};
const EM_STYLE: CSSProperties = {
  fontStyle: "italic",
  color: "rgba(255, 255, 255, 0.8)"
};
const BLOCKQUOTE_STYLE: CSSProperties = {
  margin: "0.8em 0",
  paddingLeft: "0.9em",
  borderLeft: "2px solid rgba(255, 255, 255, 0.22)",
  color: "rgba(255, 255, 255, 0.65)",
  fontStyle: "normal"
};
const CODE_INLINE_STYLE: CSSProperties = {
  padding: "1px 5px",
  borderRadius: "4px",
  background: "rgba(255, 255, 255, 0.1)",
  fontSize: "0.88em",
  fontFamily: "'SF Mono', 'Fira Code', 'Menlo', monospace",
  color: "rgba(255, 255, 255, 0.9)"
};
const CODE_BLOCK_STYLE: CSSProperties = {
  display: "block",
  padding: "14px 16px",
  borderRadius: "8px",
  background: "rgba(0, 0, 0, 0.4)",
  border: "1px solid rgba(255, 255, 255, 0.08)",
  fontSize: "0.85em",
  lineHeight: 1.55,
  fontFamily: "'SF Mono', 'Fira Code', 'Menlo', monospace",
  color: "rgba(255, 255, 255, 0.85)",
  overflowX: "auto",
  whiteSpace: "pre",
  margin: "0 0 0.75em 0"
};
const HR_STYLE: CSSProperties = {
  border: "none",
  borderTop: "1px solid rgba(255, 255, 255, 0.15)",
  margin: "0.8em 0"
};
const TABLE_WRAP_STYLE: CSSProperties = {
  overflowX: "auto",
  margin: "0.6em 0",
  borderRadius: "8px"
};
const TABLE_STYLE: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.88em",
  lineHeight: 1.45
};
const TH_STYLE: CSSProperties = {
  padding: "10px 14px",
  textAlign: "left",
  fontWeight: 600,
  color: "rgba(255, 255, 255, 0.9)",
  borderBottom: "1px solid rgba(255, 255, 255, 0.18)",
  background: "rgba(255, 255, 255, 0.05)",
  whiteSpace: "nowrap"
};
const TD_STYLE: CSSProperties = {
  padding: "9px 14px",
  borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
  color: "rgba(255, 255, 255, 0.8)"
};
const LINK_STYLE: CSSProperties = {
  color: "#1f70f7",
  textDecoration: "underline",
  cursor: "pointer"
};

/* ---- Transcript shot marker helpers (VoiceOS 0.1.45). ---- */

const CJK_CHAR = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff01-\uff9f]/;
const TERMINATOR_RUN = /[.!?…。！？]+["'”’)\]]*/g;
const ENDS_A_SENTENCE = /[.!?…。！？]["'”’)\]]*$/;
const SHOT_MARKER_GLOBAL_RE = /\[\s*(?:img|Screenshot)\s+(\d{1,3})\s*\]/gi;
const SHOT_REFERENCE_RE = /(\[\s*(?:img|Screenshot)\s+\d{1,3}\s*\])/gi;
const SHOT_REFERENCE_EXACT_RE = /^\[\s*(?:img|Screenshot)\s+(\d{1,3})\s*\]$/i;

export type TranscriptMarkerPart =
  | { type: "text"; text: string }
  | { type: "shot"; text: string; badge: number };

function gestureMarkerText(badge: number): string {
  return `[img ${badge}]`;
}

/** Splits transcript text into plain runs and `[img N]` / `[Screenshot N]` shot markers. */
export function splitTranscriptMarkers(text: string): TranscriptMarkerPart[] {
  const parts: TranscriptMarkerPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(SHOT_MARKER_GLOBAL_RE)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      parts.push({ type: "text", text: text.slice(cursor, index) });
    }
    parts.push({ type: "shot", text: match[0], badge: Number(match[1]) });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) {
    parts.push({ type: "text", text: text.slice(cursor) });
  }
  if (parts.length === 0) parts.push({ type: "text", text });
  return parts;
}

function sentenceEndAfter(text: string, from: number): number {
  const newline = text.indexOf("\n", from);
  const limit = newline === -1 ? text.length : newline;
  const re = new RegExp(TERMINATOR_RUN.source, "g");
  re.lastIndex = from;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index >= limit) break;
    const end = match.index + match[0].length;
    if (
      /[。！？]/.test(match[0]) ||
      end === text.length ||
      /\s/.test(text[end])
    ) {
      return end;
    }
  }
  return text.slice(0, limit).replace(/[ \t]+$/, "").length;
}

function sitsAtSentenceEnd(text: string, at: number): boolean {
  const before = text.slice(0, at).replace(/[ \t]+$/, "");
  if (before === "") return false;
  if (before.endsWith("\n")) return true;
  return ENDS_A_SENTENCE.test(before);
}

/**
 * Moves `[img N]` / `[Screenshot N]` tags monotonically to the end of their
 * sentence, preserving CJK character adjacency.
 */
export function moveMarkersToSentenceEnds(text: string): string {
  const parts = splitTranscriptMarkers(text);
  if (!parts.some((part) => part.type === "shot")) return text;
  const marks: Array<{ marker: string; at: number }> = [];
  let plain = "";
  let justLifted = false;
  for (const part of parts) {
    if (part.type === "shot") {
      marks.push({ marker: gestureMarkerText(part.badge), at: plain.length });
      justLifted = true;
      continue;
    }
    const run =
      justLifted && (plain === "" || /\s$/.test(plain))
        ? part.text.replace(/^[ \t]+/, "")
        : part.text;
    if (justLifted && /[ \t]$/.test(plain) && CJK_CHAR.test(run[0] ?? "")) {
      const kept = plain.replace(/[ \t]+$/, "");
      if (CJK_CHAR.test(kept.slice(-1))) plain = kept;
    }
    justLifted = false;
    plain += run;
  }
  plain = plain.replace(/[ \t]+$/, "");
  let lastTarget = 0;
  const placed = marks.map(({ marker, at: recorded }) => {
    const at = Math.min(recorded, plain.length);
    const target = Math.max(
      lastTarget,
      sitsAtSentenceEnd(plain, at) ? at : sentenceEndAfter(plain, at)
    );
    lastTarget = target;
    return { marker, target };
  });
  let out = "";
  let cursor = 0;
  for (const { marker, target } of placed) {
    out += plain.slice(cursor, target);
    cursor = target;
    const needsLeadingSpace = out.length > 0 && !/\s$/.test(out);
    const nextChar = plain[cursor];
    const needsTrailingSpace =
      nextChar !== undefined && !/\s/.test(nextChar) ? " " : "";
    out += `${needsLeadingSpace ? " " : ""}${marker}${needsTrailingSpace}`;
  }
  return out + plain.slice(cursor);
}

/** Picture glyph rendered inside inline shot chips and prompt shot badges. */
export function ShotTagImageGlyph(): ReactNode {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", fontSize: "0.95em" }}
    >
      <rect
        x="1.7"
        y="2.7"
        width="12.6"
        height="10.6"
        rx="2.4"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <circle cx="5.6" cy="6.4" r="1.25" fill="currentColor" />
      <path
        d="M3.4 11.9l2.9-3.1 2.3 2.3 2.4-2.7 2.6 3.3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const PREVIEW_MAX_W_PX = 360;
const PREVIEW_MAX_H_PX = 300;
const PREVIEW_MARGIN_PX = 8;
const PREVIEW_GAP_PX = 7;
const FADE_IN_MS = 340;
const FADE_OUT_MS = 260;
const PREVIEW_GROWABLE_BOTTOM_PX =
  AGENT_NOTCH_WINDOW_MAX_HEIGHT_PX - AGENT_NOTCH_WINDOW_SHADOW_GUTTER_Y_PX;

export interface ShotPreviewBounds {
  left: number;
  right: number;
  bottom?: number;
}

export interface ShotPreviewInteractiveRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Provides the notch card horizontal/bottom bounds getter for shot preview clamping. */
export const ShotPreviewBoundsContext = createContext<
  (() => ShotPreviewBounds | null) | null
>(null);

/** Reports each below-placed shot preview's bottom extent (`id`, `bottomPx | null`) to grow the transparent notch window. */
export const ShotPreviewExtentContext = createContext<
  ((id: string, bottomPx: number | null) => void) | null
>(null);

/** Reports each pinned shot preview's screen rect so the transparent expanded margin stays click-through except over pinned cards. */
export const ShotPreviewInteractiveRectContext = createContext<
  ((id: string, rect: ShotPreviewInteractiveRect | null) => void) | null
>(null);

export interface ShotPreviewAnchor {
  centerX: number;
  top: number;
  bottom: number;
}

export interface ShotPreviewCardLayout {
  thumb: string;
  width: number;
  height: number;
  left: number;
  top: number;
  below: boolean;
  growTo: number | null;
}

/** Computes floating shot preview placement, matching VoiceOS `layoutShotPreview`. */
export function layoutShotPreview(
  anchor: ShotPreviewAnchor,
  thumb: string,
  ratio: number,
  canGrow: boolean,
  viewport: { width: number; height: number },
  bounds?: ShotPreviewBounds | null
): ShotPreviewCardLayout {
  const viewportW = viewport.width;
  const viewportH = viewport.height;
  const leftLimit = Math.max(0, bounds?.left ?? 0) + PREVIEW_MARGIN_PX;
  const rightLimit =
    Math.min(viewportW, bounds?.right ?? viewportW) - PREVIEW_MARGIN_PX;
  let width = Math.min(PREVIEW_MAX_W_PX, Math.max(0, rightLimit - leftLimit));
  let height = width * ratio;
  if (height > PREVIEW_MAX_H_PX) {
    height = PREVIEW_MAX_H_PX;
    width = height / ratio;
  }
  const topBelow = anchor.bottom + PREVIEW_GAP_PX;
  const bottomLimit = canGrow
    ? (bounds?.bottom ?? Math.max(viewportH, PREVIEW_GROWABLE_BOTTOM_PX))
    : Math.min(viewportH, bounds?.bottom ?? viewportH);
  const roomBelow = bottomLimit - topBelow - PREVIEW_MARGIN_PX;
  const roomAbove = anchor.top - PREVIEW_GAP_PX - PREVIEW_MARGIN_PX;
  const below = roomBelow >= height || roomBelow >= roomAbove;
  const room = Math.max(0, below ? roomBelow : roomAbove);
  if (height > room) {
    height = room;
    width = height / ratio;
  }
  return {
    thumb,
    width,
    height,
    left: Math.max(
      leftLimit,
      Math.min(anchor.centerX - width / 2, Math.max(leftLimit, rightLimit - width))
    ),
    top: below ? topBelow : anchor.top - PREVIEW_GAP_PX - height,
    below,
    // Report every below-placed preview's reach so a shrinking window never
    // crops a re-hover mid-transition.
    growTo: below ? Math.ceil(topBelow + height) : null
  };
}

function isTargetInsideNode(container: unknown, target: unknown): boolean {
  if (!container || !target) return false;
  if (container === target) return true;
  const maybeNode = container as {
    contains?: (other: unknown) => boolean;
    childNodes?: unknown[];
  };
  if (typeof maybeNode.contains === "function") {
    try {
      if (maybeNode.contains(target)) return true;
    } catch {
      // Fall through to childNodes scan in minimal DOM environments.
    }
  }
  if (Array.isArray(maybeNode.childNodes)) {
    for (const child of maybeNode.childNodes) {
      if (isTargetInsideNode(child, target)) return true;
    }
  }
  return false;
}

export interface ShotPreviewTriggerOptions {
  thumb: string | null;
  ref: RefObject<HTMLElement | null>;
}

export interface ShotPreviewTriggerResult {
  anchor: ShotPreviewAnchor | null;
  hovered: boolean;
  pinned: boolean;
  lit: boolean;
  previewRef: RefObject<HTMLDivElement | null>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onMouseDown: (event: {
    stopPropagation?: () => void;
    preventDefault?: () => void;
  }) => void;
  onClick: (event: {
    stopPropagation?: () => void;
    preventDefault?: () => void;
  }) => void;
  onKeyDown: (event: {
    key: string;
    stopPropagation?: () => void;
    preventDefault?: () => void;
  }) => void;
}

/** Shared hover + click-to-pin controller for screenshot chips and tiles. */
export function useShotPreviewTrigger({
  thumb,
  ref
}: ShotPreviewTriggerOptions): ShotPreviewTriggerResult {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [anchor, setAnchor] = useState<ShotPreviewAnchor | null>(null);

  const measureAnchor = useCallback((): ShotPreviewAnchor | null => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      centerX: rect.left + rect.width / 2,
      top: rect.top,
      bottom: rect.bottom
    };
  }, [ref]);

  useEffect(() => {
    if (!thumb) {
      setHovered(false);
      setPinned(false);
      setAnchor(null);
    }
  }, [thumb]);

  useEffect(() => {
    if (!pinned || typeof document === "undefined") return undefined;
    const handleOutsideMouseDown = (event: MouseEvent): void => {
      const target = event.target;
      if (isTargetInsideNode(ref.current, target)) return;
      if (isTargetInsideNode(previewRef.current, target)) return;
      setPinned(false);
      setHovered(false);
      setAnchor(null);
    };
    const handleWindowKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault?.();
      event.stopPropagation?.();
      setPinned(false);
      setHovered(false);
      setAnchor(null);
    };
    document.addEventListener("mousedown", handleOutsideMouseDown, true);
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", handleWindowKeyDown, true);
    }
    return () => {
      document.removeEventListener("mousedown", handleOutsideMouseDown, true);
      if (typeof window !== "undefined") {
        window.removeEventListener("keydown", handleWindowKeyDown, true);
      }
    };
  }, [pinned, ref]);

  const togglePinned = useCallback((): void => {
    if (!thumb) return;
    setPinned((prev) => {
      if (prev) {
        setHovered(false);
        setAnchor(null);
        return false;
      }
      const nextAnchor = measureAnchor();
      if (!nextAnchor) return false;
      setAnchor(nextAnchor);
      return true;
    });
  }, [thumb, measureAnchor]);

  const onMouseEnter = useCallback((): void => {
    if (!thumb) return;
    const nextAnchor = measureAnchor();
    if (!nextAnchor) return;
    setHovered(true);
    setAnchor(nextAnchor);
  }, [thumb, measureAnchor]);

  const onMouseLeave = useCallback((): void => {
    setHovered(false);
    if (!pinned) setAnchor(null);
  }, [pinned]);

  const onMouseDown = useCallback(
    (event: {
      stopPropagation?: () => void;
      preventDefault?: () => void;
    }): void => {
      if (!thumb) return;
      event.stopPropagation?.();
      event.preventDefault?.();
    },
    [thumb]
  );

  const onClick = useCallback(
    (event: {
      stopPropagation?: () => void;
      preventDefault?: () => void;
    }): void => {
      if (!thumb) return;
      event.stopPropagation?.();
      togglePinned();
    },
    [thumb, togglePinned]
  );

  const onKeyDown = useCallback(
    (event: {
      key: string;
      stopPropagation?: () => void;
      preventDefault?: () => void;
    }): void => {
      if (!thumb) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault?.();
        event.stopPropagation?.();
        togglePinned();
      } else if (event.key === "Escape" && pinned) {
        event.preventDefault?.();
        event.stopPropagation?.();
        setPinned(false);
        setHovered(false);
        setAnchor(null);
      }
    },
    [thumb, pinned, togglePinned]
  );

  return {
    anchor: thumb ? anchor : null,
    hovered,
    pinned: Boolean(thumb && pinned),
    lit: Boolean(thumb && (hovered || pinned || anchor !== null)),
    previewRef,
    onMouseEnter,
    onMouseLeave,
    onMouseDown,
    onClick,
    onKeyDown
  };
}

/** Floating portal preview card shown when hovering or pinning a screenshot chip/tile. */
export function ShotFadePreview({
  thumb,
  anchor,
  pinned = false,
  previewRef
}: {
  thumb: string | null;
  anchor: ShotPreviewAnchor | null;
  pinned?: boolean;
  previewRef?: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const previewId = useId();
  const reportExtent = useContext(ShotPreviewExtentContext);
  const getBounds = useContext(ShotPreviewBoundsContext);
  const reportInteractiveRect = useContext(ShotPreviewInteractiveRectContext);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [natural, setNatural] = useState<{ src: string; ratio: number } | null>(
    null
  );
  const [card, setCard] = useState<ShotPreviewCardLayout | null>(null);
  const [shown, setShown] = useState(false);

  const naturalSrc = natural?.src ?? null;
  useEffect(() => {
    if (!thumb || naturalSrc === thumb) return;
    if (typeof Image === "undefined") {
      setNatural({ src: thumb, ratio: PREVIEW_MAX_H_PX / PREVIEW_MAX_W_PX });
      return;
    }
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        setNatural({
          src: thumb,
          ratio: probe.naturalHeight / probe.naturalWidth
        });
      }
    };
    probe.src = thumb;
    return () => {
      probe.onload = null;
    };
  }, [thumb, naturalSrc]);

  const centerX = anchor?.centerX ?? null;
  const anchorTop = anchor?.top ?? null;
  const anchorBottom = anchor?.bottom ?? null;
  const ratio = natural?.src === thumb ? natural.ratio : null;
  const canGrow = reportExtent !== null;
  const active =
    centerX !== null &&
    anchorTop !== null &&
    anchorBottom !== null &&
    Boolean(thumb) &&
    ratio !== null;

  useEffect(() => {
    if (
      centerX !== null &&
      anchorTop !== null &&
      anchorBottom !== null &&
      thumb &&
      ratio
    ) {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      const viewport = {
        width:
          typeof window !== "undefined" && typeof window.innerWidth === "number"
            ? window.innerWidth
            : 1024,
        height:
          typeof window !== "undefined" &&
          typeof window.innerHeight === "number"
            ? window.innerHeight
            : 768
      };
      setCard(
        layoutShotPreview(
          { centerX, top: anchorTop, bottom: anchorBottom },
          thumb,
          ratio,
          canGrow,
          viewport,
          getBounds?.() ?? null
        )
      );
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    }
    setShown(false);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      setCard(null);
      hideTimerRef.current = null;
    }, FADE_OUT_MS + 40);
    return undefined;
  }, [centerX, anchorTop, anchorBottom, thumb, ratio, canGrow, getBounds]);

  const growTo = active ? (card?.growTo ?? null) : null;
  useEffect(() => {
    if (!reportExtent) return undefined;
    reportExtent(previewId, growTo);
    return () => reportExtent(previewId, null);
  }, [reportExtent, previewId, growTo]);

  const pinnedLeft = pinned && active && card ? card.left : null;
  const pinnedTop = pinned && active && card ? card.top : null;
  const pinnedWidth = pinned && active && card ? card.width : null;
  const pinnedHeight = pinned && active && card ? card.height : null;
  useEffect(() => {
    if (!reportInteractiveRect) return undefined;
    if (
      pinnedLeft !== null &&
      pinnedTop !== null &&
      pinnedWidth !== null &&
      pinnedHeight !== null
    ) {
      reportInteractiveRect(previewId, {
        left: pinnedLeft,
        top: pinnedTop,
        width: pinnedWidth,
        height: pinnedHeight
      });
    } else {
      reportInteractiveRect(previewId, null);
    }
    return () => reportInteractiveRect(previewId, null);
  }, [
    reportInteractiveRect,
    previewId,
    pinnedLeft,
    pinnedTop,
    pinnedWidth,
    pinnedHeight
  ]);

  useEffect(
    () => () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    },
    []
  );

  if (!card || typeof document === "undefined" || !document.body) return null;
  const slideFrom = card.below ? -5 : 5;
  return createPortal(
    <div
      ref={previewRef}
      style={{
        position: "fixed",
        left: card.left,
        top: card.top,
        width: card.width,
        height: card.height,
        zIndex: 9999,
        pointerEvents: pinned ? "auto" : "none",
        opacity: shown ? 1 : 0,
        transform: shown ? "translateY(0)" : `translateY(${slideFrom}px)`,
        transition: `opacity ${shown ? FADE_IN_MS : FADE_OUT_MS}ms ease, transform ${shown ? FADE_IN_MS : FADE_OUT_MS}ms ease`,
        borderRadius: 11,
        overflow: "hidden",
        background: "#101014",
        boxShadow:
          "0 12px 36px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.14), 0 0 18px hsla(214, 100%, 60%, 0.18)"
      }}
    >
      <img
        src={card.thumb}
        alt=""
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          objectFit: "cover"
        }}
      />
    </div>,
    document.body
  );
}

const PILL_BACKGROUND = "rgba(255, 255, 255, 0.06)";
const PILL_BACKGROUND_HOVER = "rgba(255, 255, 255, 0.1)";

/** Inline pill chip for a transcript or prompt screenshot reference (`[img N]`). */
export function TranscriptShotChip({
  badge,
  thumb
}: {
  badge: number;
  thumb: string | null;
}): ReactNode {
  const chipRef = useRef<HTMLSpanElement | null>(null);
  const preview = useShotPreviewTrigger({ thumb, ref: chipRef });

  return (
    <span
      ref={chipRef}
      className="agent-notch-prompt-image-ref"
      onMouseEnter={preview.onMouseEnter}
      onMouseLeave={preview.onMouseLeave}
      onMouseDown={preview.onMouseDown}
      onClick={preview.onClick}
      onKeyDown={preview.onKeyDown}
      role={thumb ? "button" : "img"}
      tabIndex={thumb ? 0 : undefined}
      aria-label={`Screenshot ${badge}`}
      aria-expanded={thumb ? preview.pinned : undefined}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 3,
        minWidth: 0,
        height: 18,
        padding: "0 8px 0 7px",
        margin: "0 1px",
        borderRadius: 999,
        border: 0,
        background: preview.lit ? PILL_BACKGROUND_HOVER : PILL_BACKGROUND,
        color: "rgba(255, 255, 255, 0.56)",
        boxShadow: "none",
        boxSizing: "border-box",
        fontSize: 11,
        fontWeight: 560,
        letterSpacing: "-0.01em",
        lineHeight: 1,
        whiteSpace: "nowrap",
        verticalAlign: "0.5px",
        cursor: thumb ? "pointer" : undefined,
        transition: "background 160ms ease"
      }}
    >
      <ShotTagImageGlyph />
      {badge}
      {thumb ? (
        <ShotFadePreview
          thumb={thumb}
          anchor={preview.anchor}
          pinned={preview.pinned}
          previewRef={preview.previewRef}
        />
      ) : null}
    </span>
  );
}

/**
 * Normalizes `[img N]` / `[Screenshot N]` marker placement to sentence ends
 * and maps shot markers into interactive `TranscriptShotChip` badges.
 */
export function renderTranscriptWithShotChips(
  text: string,
  thumbsByBadge?: Record<number, string> | null
): ReactNode {
  const parts = splitTranscriptMarkers(moveMarkersToSentenceEnds(text));
  if (parts.length === 1 && parts[0].type === "text") return text;
  return parts.map((part, index) =>
    part.type === "text" ? (
      <Fragment key={index}>{part.text}</Fragment>
    ) : (
      <TranscriptShotChip
        key={index}
        badge={part.badge}
        thumb={thumbsByBadge?.[part.badge] ?? null}
      />
    )
  );
}

/* ---- Inline parsing: code spans, links, bold, italic, shot refs. ---- */

const INLINE_TOKEN_RE =
  /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(_[^_]+_)|(\[[^\]]+\]\([^)\s]+\))/g;

function decorateShotReferences(
  text: string,
  keyBase: string,
  thumbsByBadge?: Record<number, string> | null
): ReactNode[] {
  return text.split(SHOT_REFERENCE_RE).map((part, index) => {
    const match = SHOT_REFERENCE_EXACT_RE.exec(part);
    if (!match) return part;
    const badge = Number(match[1]);
    return (
      <TranscriptShotChip
        key={`${keyBase}-shot-${index}`}
        badge={badge}
        thumb={thumbsByBadge?.[badge] ?? null}
      />
    );
  });
}

function renderInline(
  text: string,
  keyBase: string,
  options?: {
    isPrompt?: boolean;
    decorateShots?: boolean;
    thumbsByBadge?: Record<number, string> | null;
  }
): ReactNode[] {
  const isPrompt = options?.isPrompt ?? false;
  const decorateShots = options?.decorateShots ?? false;
  const thumbsByBadge = options?.thumbsByBadge ?? null;
  const pushPlain = (nodes: ReactNode[], slice: string, segIndex: number): void => {
    if (!slice) return;
    if (decorateShots) {
      nodes.push(
        ...decorateShotReferences(slice, `${keyBase}-p${segIndex}`, thumbsByBadge)
      );
    } else {
      nodes.push(slice);
    }
  };

  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > last) {
      pushPlain(nodes, text.slice(last, match.index), index);
    }
    const token = match[0];
    const key = `${keyBase}-${index++}`;
    if (token.startsWith("`")) {
      nodes.push(
        <code key={key} style={isPrompt ? undefined : CODE_INLINE_STYLE}>
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**")) {
      const inner = token.slice(2, -2);
      nodes.push(
        <strong key={key} style={isPrompt ? undefined : STRONG_STYLE}>
          {decorateShots
            ? decorateShotReferences(inner, key, thumbsByBadge)
            : inner}
        </strong>
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      const label = linkMatch?.[1] ?? token;
      const href = linkMatch?.[2] ?? "";
      nodes.push(
        <a
          key={key}
          href={href}
          tabIndex={isPrompt ? -1 : undefined}
          style={isPrompt ? undefined : LINK_STYLE}
          onClick={(event) => event.preventDefault()}
        >
          {label}
        </a>
      );
    } else {
      const inner = token.slice(1, -1);
      nodes.push(
        <em key={key} style={isPrompt ? undefined : EM_STYLE}>
          {decorateShots
            ? decorateShotReferences(inner, key, thumbsByBadge)
            : inner}
        </em>
      );
    }
    last = match.index + token.length;
  }
  if (last < text.length) {
    pushPlain(nodes, text.slice(last), index);
  }
  return nodes;
}

/* ---- Block parsing. ---- */

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE_RE = /^\s*```(.*)$/;
const TASK_ITEM_RE = /^\[([ xX])\](?:\s+(.*))?$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

export function VoiceOsMarkdown({
  text,
  variant = "default",
  thumbsByBadge = null
}: {
  text: string;
  variant?: "default" | "prompt";
  thumbsByBadge?: Record<number, string> | null;
}): ReactNode {
  const isPrompt = variant === "prompt";
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  const nextKey = (): string => `b-${blockKey++}`;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i++;
      continue;
    }

    // Fenced code block.
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++; // consume closing fence
      blocks.push(
        <pre key={nextKey()} style={isPrompt ? undefined : CODE_BLOCK_STYLE}>
          <code>{body.join("\n")}</code>
        </pre>
      );
      continue;
    }

    // Horizontal rule.
    if (HR_RE.test(line)) {
      blocks.push(<hr key={nextKey()} style={isPrompt ? undefined : HR_STYLE} />);
      i++;
      continue;
    }

    // Heading.
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      const style = isPrompt
        ? undefined
        : level === 1
          ? H1_STYLE
          : level === 2
            ? H2_STYLE
            : H3_STYLE;
      const content = renderInline(heading[2], nextKey(), {
        isPrompt,
        decorateShots: isPrompt && level <= 3,
        thumbsByBadge
      });
      if (level === 1) blocks.push(<h1 key={nextKey()} style={style}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={nextKey()} style={style}>{content}</h2>);
      else if (level === 3) blocks.push(<h3 key={nextKey()} style={style}>{content}</h3>);
      else blocks.push(<h4 key={nextKey()} style={style}>{content}</h4>);
      i++;
      continue;
    }

    // Table.
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1])
    ) {
      const header = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        lines[i].includes("|")
      ) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const tableNode = (
        <table key={isPrompt ? nextKey() : undefined} style={isPrompt ? undefined : TABLE_STYLE}>
          <thead>
            <tr>
              {header.map((cell, ci) => (
                <th key={ci} style={isPrompt ? undefined : TH_STYLE}>
                  {renderInline(cell, `th-${ci}`, { isPrompt })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td key={ci} style={isPrompt ? undefined : TD_STYLE}>
                    {renderInline(cell, `td-${ri}-${ci}`, { isPrompt })}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
      blocks.push(
        isPrompt ? (
          tableNode
        ) : (
          <div key={nextKey()} style={TABLE_WRAP_STYLE}>
            {tableNode}
          </div>
        )
      );
      continue;
    }

    // Blockquote.
    if (QUOTE_RE.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        quote.push(QUOTE_RE.exec(lines[i])?.[1] ?? "");
        i++;
      }
      blocks.push(
        <blockquote key={nextKey()} style={isPrompt ? undefined : BLOCKQUOTE_STYLE}>
          <VoiceOsMarkdown
            text={quote.join("\n")}
            variant={variant}
            thumbsByBadge={thumbsByBadge}
          />
        </blockquote>
      );
      continue;
    }

    // Unordered list.
    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && UL_RE.test(lines[i])) {
        items.push(UL_RE.exec(lines[i])?.[1] ?? "");
        i++;
      }
      blocks.push(
        <ul key={nextKey()} style={isPrompt ? undefined : UL_STYLE}>
          {items.map((item, ii) => {
            const taskMatch = isPrompt ? TASK_ITEM_RE.exec(item) : null;
            if (taskMatch) {
              const checked = taskMatch[1].toLowerCase() === "x";
              return (
                <li key={ii} style={{ listStyleType: "none" }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    readOnly
                    tabIndex={-1}
                    style={{ pointerEvents: "none" }}
                  />
                  {renderInline(taskMatch[2] ?? "", `ul-${ii}`, {
                    isPrompt,
                    decorateShots: isPrompt,
                    thumbsByBadge
                  })}
                </li>
              );
            }
            return (
              <li key={ii} style={isPrompt ? undefined : LI_STYLE}>
                {renderInline(item, `ul-${ii}`, {
                  isPrompt,
                  decorateShots: isPrompt,
                  thumbsByBadge
                })}
              </li>
            );
          })}
        </ul>
      );
      continue;
    }

    // Ordered list.
    if (OL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && OL_RE.test(lines[i])) {
        items.push(OL_RE.exec(lines[i])?.[1] ?? "");
        i++;
      }
      blocks.push(
        <ol key={nextKey()} style={isPrompt ? undefined : OL_STYLE}>
          {items.map((item, ii) => (
            <li key={ii} style={isPrompt ? undefined : LI_STYLE}>
              {renderInline(item, `ol-${ii}`, {
                isPrompt,
                decorateShots: isPrompt,
                thumbsByBadge
              })}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph: gather until a blank line or a new block starter.
    const paragraph: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !FENCE_RE.test(lines[i]) &&
      !HEADING_RE.test(lines[i]) &&
      !HR_RE.test(lines[i]) &&
      !UL_RE.test(lines[i]) &&
      !OL_RE.test(lines[i]) &&
      !QUOTE_RE.test(lines[i])
    ) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={nextKey()} style={isPrompt ? undefined : P_STYLE}>
        {renderInline(paragraph.join(" "), nextKey(), {
          isPrompt,
          decorateShots: isPrompt,
          thumbsByBadge
        })}
      </p>
    );
  }

  return <>{blocks}</>;
}

/* ---- Composed wrappers matching the VoiceOS notch render tree. ---- */

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Computes the edge-fade mask class for a scrollable response body so clipped
 * prose trails off with VoiceOS's 22px gradient ramp instead of a hard cut.
 */
export function computeScrollFadeClass(
  scrollHeight: number,
  clientHeight: number,
  scrollTop: number
): string {
  const overflowing = scrollHeight - 1 > clientHeight;
  const top = overflowing && scrollTop > 1;
  const bottom = overflowing && scrollTop + clientHeight < scrollHeight - 1;
  if (top && bottom) return " agent-notch-response-scroll-fade-both";
  if (top) return " agent-notch-response-scroll-fade-top";
  if (bottom) return " agent-notch-response-scroll-fade-bottom";
  return "";
}

/**
 * Tracks scroll position and container/content resizes to drive the top/bottom
 * edge-fade mask classes on `VoiceOsAnswer`.
 */
export function useScrollEdgeFade(deps: DependencyList = []): {
  scrollRef: RefObject<HTMLDivElement | null>;
  fadeClass: string;
} {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [fadeClass, setFadeClass] = useState("");

  useIsomorphicLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      setFadeClass((prev) => (prev === "" ? prev : ""));
      return;
    }

    const update = (): void => {
      const next = computeScrollFadeClass(
        el.scrollHeight,
        el.clientHeight,
        el.scrollTop
      );
      setFadeClass((prev) => (prev === next ? prev : next));
    };

    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);

    return () => {
      el.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, deps);

  return { scrollRef, fadeClass };
}

export interface VoiceOsAnswerProps {
  text: string;
  /** Max height of the scroll region, matching VoiceOS `answerMaxHeight`. */
  maxHeight?: number;
  isError?: boolean;
}

/**
 * ResponseScroll + NotchAnswerReveal (bundle 259004-259127 + 186086-186108).
 * Inline styles are the exact ones VoiceOS sets on the scroll container and the
 * markdown wrapper.
 */
export function VoiceOsAnswer({
  text,
  maxHeight = 360,
  isError = false
}: VoiceOsAnswerProps): ReactNode {
  const { scrollRef, fadeClass } = useScrollEdgeFade([text, maxHeight, isError]);

  return (
    <div
      ref={scrollRef}
      className={`agent-notch-response-scroll agent-notch-card-present${isError ? " agent-notch-response-error" : ""}${fadeClass}`}
      style={{
        padding: isError ? "10px 16px 12px" : "4px 14px 8px",
        fontSize: 15,
        lineHeight: 1.5,
        color: "rgba(255, 255, 255, 0.95)",
        overflowY: "auto",
        overflowX: "hidden",
        maxHeight: `${Math.max(0, maxHeight)}px`,
        boxSizing: "border-box"
      }}
    >
      <div
        className="ask-response-markdown vos-answer-reveal"
        style={{
          fontSize: 15,
          lineHeight: isError ? "22px" : 1.5,
          color: isError ? "rgba(255, 255, 255, 0.92)" : undefined
        }}
      >
        <VoiceOsMarkdown text={text} />
      </div>
    </div>
  );
}

const COMPOSER_LINE_HEIGHT_PX = 22;
const COMPOSER_VERTICAL_PADDING_PX = 16;
const COMPOSER_MAX_VISIBLE_LINES = 3;
const COMPOSER_PILL_RADIUS_PX = 19;
const COMPOSER_TRANSITION = "height 340ms cubic-bezier(0.45, 0, 0.55, 1)";
const PROMPT_VERTICAL_PADDING_PX = 32;
const TRANSCRIPT_COLLAPSED_MAX_LINES = 2;
const TRANSCRIPT_COLLAPSED_PEEK_PX = 18;
const TRANSCRIPT_COLLAPSED_INNER_CLAMP_PX =
  TRANSCRIPT_COLLAPSED_MAX_LINES * COMPOSER_LINE_HEIGHT_PX +
  TRANSCRIPT_COLLAPSED_PEEK_PX;

function normalizeComposerKeyToken(key: string, platform: string): string {
  const lower = key.trim().toLowerCase();
  switch (lower) {
    case "ctrl":
    case "control":
    case "commandorcontrol":
    case "cmdorctrl":
      return "control";
    case "alt":
    case "option":
      return platform === "darwin" ? "option" : "alt";
    case "shift":
      return "shift";
    case "meta":
    case "win":
    case "windows":
    case "super":
    case "command":
    case "cmd":
      return platform === "darwin" ? "command" : "win";
    case "space":
      return "space";
    default:
      return lower || key;
  }
}

export function formatComposerKeycaps(keys: readonly string[]): string[] {
  const platform = detectShortcutPlatform();
  return keys
    .map((key) =>
      getKeyDisplay(normalizeComposerKeyToken(key, platform), platform, {
        format: "label"
      })
    )
    .filter(Boolean);
}

function measureTextareaLines(
  el: HTMLTextAreaElement | null,
  text: string,
  verticalPaddingPx: number
): number {
  const explicitLines = Math.max(
    1,
    text.replace(/\r\n?/g, "\n").split("\n").length
  );
  if (text.length === 0) return 1;
  if (
    !el ||
    typeof el.scrollHeight !== "number" ||
    !Number.isFinite(el.scrollHeight) ||
    el.scrollHeight <= 0
  ) {
    return explicitLines;
  }
  const previousHeight = el.style.height;
  el.style.height = "auto";
  const rawScrollHeight = el.scrollHeight;
  el.style.height = previousHeight;
  if (
    typeof rawScrollHeight !== "number" ||
    !Number.isFinite(rawScrollHeight) ||
    rawScrollHeight <= 0
  ) {
    return explicitLines;
  }
  const contentHeight = Math.max(0, rawScrollHeight - verticalPaddingPx);
  return Math.max(1, Math.ceil((contentHeight - 1) / COMPOSER_LINE_HEIGHT_PX));
}

function assignRef<T>(
  ref: RefObject<T | null> | undefined,
  value: T | null
): void {
  if (ref) {
    ref.current = value;
  }
}

export interface VoiceOsBottomComposerProps {
  keys: string[];
  draft: string;
  isRestoring?: boolean;
  isExiting?: boolean;
  autoFocusTrigger?: number;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  onDraftChange: (value: string) => void;
  onSubmit: (text: string) => void;
  onFocusComposer?: () => void;
  onCancelFocus?: () => void;
}

/** Bare transparent bottom follow-up / initial composer matching VoiceOS Image 1. */
export function VoiceOsBottomComposer({
  keys,
  draft,
  isRestoring = false,
  isExiting = false,
  autoFocusTrigger = 0,
  textareaRef: externalTextareaRef,
  onDraftChange,
  onSubmit,
  onFocusComposer,
  onCancelFocus
}: VoiceOsBottomComposerProps): ReactNode {
  const internalTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [lineCount, setLineCount] = useState(1);

  const formattedKeys = useMemo(() => formatComposerKeycaps(keys), [keys]);

  useIsomorphicLayoutEffect(() => {
    const measured = measureTextareaLines(
      internalTextareaRef.current,
      draft,
      COMPOSER_VERTICAL_PADDING_PX
    );
    const nextLines = Math.min(COMPOSER_MAX_VISIBLE_LINES, measured);
    setLineCount((prev) => (prev === nextLines ? prev : nextLines));
  }, [draft]);

  useEffect(() => {
    if (autoFocusTrigger <= 0) return;
    const focusNow = (): void => {
      const el = internalTextareaRef.current;
      if (!el) return;
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus?.();
      }
      const len = el.value?.length ?? 0;
      el.setSelectionRange?.(len, len);
    };
    focusNow();
    const raf = requestAnimationFrame(focusNow);
    return () => cancelAnimationFrame(raf);
  }, [autoFocusTrigger]);

  const wrapperClass = isExiting
    ? "agent-notch-composer is-exiting"
    : isRestoring
      ? "agent-notch-composer is-restoring"
      : "agent-notch-composer";

  const focusFromContainer = (): void => {
    onFocusComposer?.();
    const el = internalTextareaRef.current;
    if (!el) return;
    if (typeof document === "undefined" || document.activeElement !== el) {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus?.();
      }
    }
  };

  return (
    <div
      className={wrapperClass}
      data-agent-notch-skip-focus="true"
      aria-hidden={isExiting || undefined}
      onMouseDown={(event) => {
        event.stopPropagation();
        focusFromContainer();
      }}
      onClick={(event) => {
        event.stopPropagation();
        focusFromContainer();
      }}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        pointerEvents: isExiting ? "none" : "auto"
      }}
    >
      <div style={{ position: "relative", width: "100%" }}>
        <textarea
          ref={(node) => {
            internalTextareaRef.current = node;
            assignRef(externalTextareaRef, node);
          }}
          className="agent-notch-composer-input"
          rows={1}
          aria-label="Ask anything"
          placeholder={formattedKeys.length > 0 ? "" : "Type or hold"}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onMouseDown={(event) => {
            event.stopPropagation?.();
            onFocusComposer?.();
          }}
          onFocus={() => {
            onFocusComposer?.();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              const trimmed = draft.trim();
              if (trimmed) {
                onSubmit(trimmed);
              }
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation?.();
              event.currentTarget?.blur?.();
              onCancelFocus?.();
            }
          }}
          style={{
            display: "block",
            background: "transparent",
            border: "none",
            boxShadow: "none",
            outline: "none",
            resize: "none",
            borderRadius: COMPOSER_PILL_RADIUS_PX,
            padding: "8px 16px",
            margin: 0,
            width: "100%",
            boxSizing: "border-box",
            fontSize: 15,
            lineHeight: `${COMPOSER_LINE_HEIGHT_PX}px`,
            fontFamily: "inherit",
            color: "rgba(255, 255, 255, 0.95)",
            height: lineCount * COMPOSER_LINE_HEIGHT_PX + COMPOSER_VERTICAL_PADDING_PX,
            overflowY: lineCount >= COMPOSER_MAX_VISIBLE_LINES ? "auto" : "hidden",
            transition: COMPOSER_TRANSITION
          }}
        />
        {!draft && formattedKeys.length > 0 && (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 0,
              left: 16,
              right: 16,
              height: COMPOSER_LINE_HEIGHT_PX + COMPOSER_VERTICAL_PADDING_PX,
              display: "flex",
              alignItems: "center",
              gap: 5,
              pointerEvents: "none",
              fontSize: 15,
              fontWeight: 450,
              letterSpacing: "0.2px",
              color: "rgba(236, 239, 247, 0.62)",
              whiteSpace: "nowrap",
              overflow: "hidden"
            }}
          >
            <span>Type or hold</span>
            {formattedKeys.map((key, index) => (
              <kbd key={`${key}-${index}`} className="agent-notch-keycap">
                {key}
              </kbd>
            ))}
            <span>to speak</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Passive push-to-talk hint bar matching VoiceOS's bottom composer slot. */
export function VoiceOsBottomHint({ keys }: { keys: string[] }): ReactNode {
  const formattedKeys = useMemo(() => formatComposerKeycaps(keys), [keys]);
  return (
    <div
      className="agent-notch-composer"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 5,
        height: 36,
        padding: "6px 14px 4px",
        fontSize: 15,
        fontWeight: 450,
        letterSpacing: "0.2px",
        color: "rgba(236, 239, 247, 0.62)",
        whiteSpace: "nowrap",
        overflow: "hidden",
        pointerEvents: "none",
        boxSizing: "border-box"
      }}
    >
      <span>Type or hold</span>
      {formattedKeys.map((key, index) => (
        <kbd key={`${key}-${index}`} className="agent-notch-keycap">
          {key}
        </kbd>
      ))}
      <span>to speak</span>
    </div>
  );
}

export interface VoiceOsPromptProps {
  text: string;
  isEditing?: boolean;
  onStartEdit?: () => void;
  onSubmitEdit?: (text: string) => void;
  onCancelEdit?: () => void;
  gestureShotThumbs?: Record<number, string> | null;
}

function EditPencilIcon({ size = 12 }: { size?: number }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </svg>
  );
}

/** The submitted prompt card (gray rounded pill with 2-line overflow clamp & inline edit). */
export function VoiceOsPrompt({
  text,
  isEditing = false,
  onStartEdit,
  onSubmitEdit,
  onCancelEdit,
  gestureShotThumbs
}: VoiceOsPromptProps): ReactNode {
  const [draft, setDraft] = useState(text);
  const [isHovered, setIsHovered] = useState(false);
  const [isTranscriptExpanded, setIsTranscriptExpanded] = useState(false);
  const [isTranscriptOverflowing, setIsTranscriptOverflowing] = useState(false);
  const [editorLineCount, setEditorLineCount] = useState(1);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const transcriptBubbleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isEditing) {
      setDraft(text);
    }
  }, [text, isEditing]);

  useIsomorphicLayoutEffect(() => {
    setIsTranscriptExpanded(false);
  }, [text]);

  useIsomorphicLayoutEffect(() => {
    if (isEditing) return;
    const el = transcriptBubbleRef.current;
    const measure = (): void => {
      const explicitLines = text.replace(/\r\n?/g, "\n").split("\n").length;
      const measuredHeight =
        el && typeof el.scrollHeight === "number" && Number.isFinite(el.scrollHeight)
          ? el.scrollHeight
          : 0;
      const overflowing =
        measuredHeight > TRANSCRIPT_COLLAPSED_INNER_CLAMP_PX ||
        explicitLines > TRANSCRIPT_COLLAPSED_MAX_LINES;
      setIsTranscriptOverflowing((prev) => (prev === overflowing ? prev : overflowing));
    };
    measure();
    if (!el) return;
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [text, isEditing]);

  useEffect(() => {
    if (isEditing && textareaRef.current) {
      try {
        textareaRef.current.focus({ preventScroll: true });
      } catch {
        textareaRef.current.focus?.();
      }
      const len = textareaRef.current.value?.length ?? 0;
      textareaRef.current.setSelectionRange?.(len, len);
    }
  }, [isEditing]);

  useIsomorphicLayoutEffect(() => {
    if (!isEditing) return;
    const measured = measureTextareaLines(
      textareaRef.current,
      draft,
      PROMPT_VERTICAL_PADDING_PX
    );
    setEditorLineCount((prev) => (prev === measured ? prev : measured));
  }, [draft, isEditing]);

  const isEditorClamped = editorLineCount > TRANSCRIPT_COLLAPSED_MAX_LINES;
  const editorContentHeightPx = isEditorClamped
    ? TRANSCRIPT_COLLAPSED_INNER_CLAMP_PX
    : Math.max(1, editorLineCount) * COMPOSER_LINE_HEIGHT_PX;
  const editorBoxHeightPx = editorContentHeightPx + PROMPT_VERTICAL_PADDING_PX;

  if (isEditing) {
    return (
      <div
        className="agent-notch-card-present agent-notch-prompt-pill"
        data-agent-notch-skip-focus="true"
        style={{
          position: "relative",
          background: "rgba(255, 255, 255, 0.09)",
          borderRadius: "24px",
          padding: 0,
          fontSize: 15,
          lineHeight: `${COMPOSER_LINE_HEIGHT_PX}px`,
          color: "rgba(255, 255, 255, 0.9)",
          boxSizing: "border-box",
          width: "100%",
          cursor: "text",
          transition: "background 140ms ease"
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <textarea
          ref={textareaRef}
          className="agent-notch-composer-input"
          rows={1}
          aria-label="Edit your message"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (draft.trim()) {
                onSubmitEdit?.(draft.trim());
              }
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation?.();
              onCancelEdit?.();
            }
          }}
          style={{
            display: "block",
            width: "100%",
            background: "transparent",
            border: "none",
            boxShadow: "none",
            borderRadius: "24px",
            outline: "none",
            margin: 0,
            padding: "16px 16px",
            fontSize: 15,
            lineHeight: `${COMPOSER_LINE_HEIGHT_PX}px`,
            color: "rgba(255, 255, 255, 0.9)",
            fontFamily: "inherit",
            resize: "none",
            boxSizing: "border-box",
            height: editorBoxHeightPx,
            overflowY: isEditorClamped ? "auto" : "hidden",
            transition: COMPOSER_TRANSITION
          }}
        />
      </div>
    );
  }

  const isTranscriptCollapsed = isTranscriptOverflowing && !isTranscriptExpanded;

  return (
    <div
      className="agent-notch-card-present agent-notch-prompt-pill"
      data-agent-notch-skip-focus="true"
      aria-expanded={isTranscriptOverflowing ? isTranscriptExpanded : undefined}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onClick={() => {
        if (isTranscriptOverflowing) {
          setIsTranscriptExpanded((expanded) => !expanded);
        } else {
          onStartEdit?.();
        }
      }}
      style={{
        position: "relative",
        background: isHovered
          ? "rgba(255, 255, 255, 0.09)"
          : "rgba(255, 255, 255, 0.07)",
        borderRadius: "24px",
        padding: "16px 16px",
        fontSize: 15,
        lineHeight: `${COMPOSER_LINE_HEIGHT_PX}px`,
        color: "rgba(255, 255, 255, 0.9)",
        boxSizing: "border-box",
        width: "100%",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        cursor: isTranscriptOverflowing || onStartEdit ? "pointer" : "default",
        transition: "background 140ms ease"
      }}
    >
      <div
        ref={transcriptBubbleRef}
        className={isTranscriptCollapsed ? "agent-notch-transcript-collapsed" : undefined}
        style={
          isTranscriptCollapsed
            ? {
                maxHeight: TRANSCRIPT_COLLAPSED_INNER_CLAMP_PX,
                overflow: "hidden"
              }
            : undefined
        }
      >
        <span className="vos-prompt-reveal">
          {renderTranscriptWithShotChips(text, gestureShotThumbs)}
        </span>
      </div>
      {onStartEdit && (
        <button
          type="button"
          aria-label="Edit message"
          title="Edit message"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onStartEdit();
          }}
          style={{
            position: "absolute",
            top: 16,
            right: 10,
            width: 22,
            height: 22,
            borderRadius: "50%",
            border: "none",
            background: "rgba(28, 28, 32, 0.92)",
            color: "rgba(255, 255, 255, 0.9)",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            opacity: isHovered ? 1 : 0,
            transition: "opacity 150ms ease",
            padding: 0
          }}
        >
          <EditPencilIcon size={12} />
        </button>
      )}
    </div>
  );
}
