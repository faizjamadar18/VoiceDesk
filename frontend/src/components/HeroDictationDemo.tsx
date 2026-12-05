"use client";

import { useEffect, useRef, useState } from "react";
import "./hero-dictation-demo.css";

const DESIGN_WIDTH = 1100;
const MIN_IFRAME_WIDTH = 810;
const IFRAME_HEIGHT = 680;
const CROP_HEIGHT = 680;

/**
 * Renders the self-contained VoiceDesk dictation deck with its own scene
 * styles and animation. No external runtime or third-party origin is used.
 */
export default function HeroDictationDemo() {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState({ width: DESIGN_WIDTH, scale: 1 });

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const update = () => {
      const available = frame.clientWidth;
      const width = Math.max(Math.min(available, DESIGN_WIDTH), MIN_IFRAME_WIDTH);
      setLayout({ width, scale: available / width });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="hero-dictation-demo w-full bg-transparent pt-28 md:pt-36 pb-16 md:pb-24" aria-label="Voice dictation demo">
      <p className="hero-dictation-heading">
        <span>Built-in dictation types the words it hears.</span>
        <b>VoiceDesk types the sentence you meant.</b>
      </p>
      <div className="mx-auto w-full max-w-[1100px] px-4 md:px-0">
        <div
          ref={frameRef}
          className="relative mx-auto w-full overflow-hidden"
          style={{ height: CROP_HEIGHT * layout.scale }}
        >
          <iframe
            src="/voicedesk-demo/index.html"
            title="Voice dictation demo"
            loading="lazy"
            scrolling="no"
            style={{
              position: "absolute",
              top: 0,
              left: "50%",
              width: layout.width,
              height: IFRAME_HEIGHT,
              transform: `translateX(-50%) scale(${layout.scale})`,
              transformOrigin: "top center",
              border: 0,
              background: "transparent",
            }}
          />
        </div>
      </div>
    </section>
  );
}
