"use client";

import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";

/**
 * Ratios used by the VoiceOS demo videos. The observer needs the .4 crossing
 * so playback starts once 40% of the demo is visible.
 */
export const DEMO_VIEW_THRESHOLDS = [0, 0.2, 0.4, 0.6, 0.8, 1];

type InViewOptions = {
  /** Ratio at which the element becomes active. */
  enterAt?: number;
  /** Ratio below which it becomes inactive. Defaults to `enterAt`. */
  exitAt?: number;
};

type InViewState = {
  /** Whether the element is currently past the enter/exit ratio. */
  inView: boolean;
  /** Increments every time the element enters view. */
  entryId: number;
};

/**
 * Tracks whether an element has crossed into view. `enterAt` and `exitAt` can
 * differ to add a little hysteresis and avoid restarting a demo on scroll jitter.
 */
export function useInView(
  target: RefObject<Element | null>,
  { enterAt = 0.4, exitAt = enterAt }: InViewOptions = {}
): InViewState {
  const [state, setState] = useState<InViewState>({ inView: false, entryId: 0 });

  useEffect(() => {
    const element = target.current;
    if (!element) return;

    const thresholds = Array.from(
      new Set([...DEMO_VIEW_THRESHOLDS, enterAt, exitAt])
    ).sort((a, b) => a - b);

    const observer = new IntersectionObserver(
      ([entry]) => {
        const ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
        setState((prev) => {
          const inView = prev.inView ? ratio >= exitAt : ratio >= enterAt;
          if (inView === prev.inView) return prev;
          return {
            inView,
            entryId: inView ? prev.entryId + 1 : prev.entryId,
          };
        });
      },
      { threshold: thresholds }
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [target, enterAt, exitAt]);

  return state;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotion() {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** Tracks the user's reduced-motion preference, including live changes. */
export function usePrefersReducedMotion() {
  return useSyncExternalStore(subscribeToReducedMotion, getReducedMotion, () => false);
}
