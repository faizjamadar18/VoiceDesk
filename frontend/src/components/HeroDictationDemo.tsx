"use client";

import "./hero-dictation-demo.css";

const IFRAME_HEIGHT = 680;

/**
 * Renders the self-contained VoiceDesk dictation deck with its own scene
 * styles and animation. No external runtime or third-party origin is used.
 */
export default function HeroDictationDemo() {
  return (
    <section className="hero-dictation-demo w-full bg-transparent pt-28 md:pt-36 pb-16 md:pb-24" aria-label="Voice dictation demo">
      <p className="hero-dictation-heading">
        <span>That was agent mode. Now dictation mode, each on its own keystroke.</span>
        <b>It knows where you are currently living, so the words fit the app.</b>
      </p>
      <div className="mx-auto w-full max-w-[1100px] px-4 md:px-0">
        <div className="relative mx-auto w-full overflow-hidden" style={{ height: IFRAME_HEIGHT }}>
          <iframe
            src="/voicedesk-demo/index.html"
            title="Voice dictation demo"
            loading="lazy"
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
        </div>
      </div>
    </section>
  );
}
