"use client";

import { useEffect, useRef, useState } from "react";
import "./hero-dictation-demo.css";

const DESIGN_WIDTH = 1100;
const MIN_IFRAME_WIDTH = 810;
const IFRAME_HEIGHT = 900;
const CROP_HEIGHT = 568;

function resolveDemoOrigin() {
  const configured = process.env.NEXT_PUBLIC_AQUA_DEMO_ORIGIN;
  if (configured) return configured;
  if (typeof window === "undefined") return null;

  const url = new URL(window.location.href);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    url.hostname = "aqua.localtest.me";
  } else if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) {
    url.hostname = "aqua.localtest.me";
  } else {
    url.hostname = `aqua.${url.hostname.replace(/^www\./, "")}`;
  }
  url.pathname = "/";
  url.search = "vd=3";
  url.hash = "";
  return url.toString();
}

/**
 * Renders the live Aqua hero deck in an isolated document. The proxy serves the
 * real page at a subdomain so its own React animation runs untouched, while an
 * injected stylesheet strips the page chrome and background.
 *
 * Dev uses `aqua.localtest.me`. In production map `aqua.<your-domain>` to this
 * same deployment, or set NEXT_PUBLIC_AQUA_DEMO_ORIGIN to a deployed proxy origin.
 */
export default function HeroDictationDemo() {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState({ width: DESIGN_WIDTH, scale: 1 });
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    // The demo origin depends on window.location, so it can only be resolved after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSrc(resolveDemoOrigin());
  }, []);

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
          {src ? (
            <iframe
              src={src}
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
          ) : null}
        </div>
      </div>
    </section>
  );
}
