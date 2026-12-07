"use client";

import { useCallback, useEffect, useRef } from "react";
import { useInView } from "@/hooks/useInView";
import "./hero-dictation-demo.css";

const IFRAME_HEIGHT = 680;
const DECK_MESSAGE = "voicedesk-dictation";

/**
 * Renders the self-contained VoiceDesk dictation deck with its own scene
 * styles and animation. No external runtime or third-party origin is used.
 *
 * The iframe stays mounted for the life of the page so scrolling never
 * unmounts or reloads it. The deck itself listens for restart/pause messages,
 * which keeps its loop on screen instead of running in the background.
 */
export default function HeroDictationDemo() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const { inView } = useInView(sectionRef, { enterAt: 0.4, exitAt: 0.1 });

  const send = useCallback((action: "restart" | "pause") => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: DECK_MESSAGE, action },
      "*"
    );
  }, []);

  useEffect(() => {
    send(inView ? "restart" : "pause");
  }, [inView, send]);

  return (
    <section
      ref={sectionRef}
      id="dictation"
      className="hero-dictation-demo w-full bg-transparent pt-28 md:pt-36 pb-16 md:pb-24"
      aria-label="Voice dictation demo"
    >
      <p className="hero-dictation-heading">
        <span>That was agent mode. Now dictation mode, each on its own keystroke.</span>
        <b>It knows where you are currently living, so the words fit the app.</b>
      </p>
      <div className="mx-auto w-full max-w-[1100px] px-4 md:px-0">
        <div className="relative mx-auto w-full overflow-hidden" style={{ height: IFRAME_HEIGHT }}>
          {showIframe ? (
            <iframe
              key={entryId}
              src="/voicedesk-demo/index.html"
              title="Voice dictation demo"
              scrolling="no"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: IFRAME_HEIGHT,
                border: 0,
                background: "transparent",
              }}
            />
          ) : null}
          {inView && reducedMotion && !showIframe ? (
            <button
              type="button"
              onClick={() => setManualEntry(entryId)}
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 text-sm font-medium text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-2"
              aria-label="Play the dictation demo"
            >
              <span className="grid h-16 w-16 place-items-center rounded-full bg-gray-900 text-white shadow-lg">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5.5v13l11-6.5z" />
                </svg>
              </span>
              <span>Play the dictation demo</span>
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
