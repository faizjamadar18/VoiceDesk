"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import "./closing-cta.css";

/** App icons cycled through the three-slot capsule, in the same order as the reference. */
const APPS = [
  "slack",
  "mail",
  "claude",
  "cursor",
  "messages",
  "chatgpt",
  "grokbot",
  "notion",
  "whatsapp",
  "hermes",
  "linear",
  "gmail",
  "muse",
  "vscode",
  "outlook",
  "gemini",
  "notes",
  "teams",
  "codex",
  "safari",
  "word",
] as const;

const CTA_HREF =
  "https://github.com/faizjamadar18/VoiceDesk/releases/latest/download/VoiceDesk-Setup.exe";

function WindowsGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 1000 1000" fill="currentColor" preserveAspectRatio="xMidYMid meet">
      <path d="M0 0h460v460H0zM540 0h460v460H540zM0 540h460v460H0zM540 540h460v460H540z" />
    </svg>
  );
}

/** The dark microphone pill: orb plus five live level bars. */
function InstantPill({
  barRefs,
}: {
  barRefs: MutableRefObject<(HTMLSpanElement | null)[]>;
}) {
  return (
    <span className="vd-pill" aria-hidden="true">
      <span className="vd-pill__inner">
        <span className="vd-pill__surface">
          <span className="vd-pill__content">
            <span className="vd-bars">
              {[0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className="vd-bar"
                  ref={(el) => {
                    barRefs.current[i] = el;
                  }}
                />
              ))}
            </span>
          </span>
        </span>
      </span>
    </span>
  );
}

/** Three glass tiles that slide through the app list, one step per tune. */
function AppCapsule({ steps }: { steps: number[] }) {
  return (
    <span className="vd-capsule" aria-hidden="true">
      {steps.map((step, tile) => {
        const shown = (3 * step + tile) % APPS.length;
        return (
          <span className="vd-tile" key={tile}>
            {APPS.map((app, index) => (
              <img
                key={app}
                src={`/voicedesk-closing/app-icons/${app}.webp`}
                alt=""
                width={320}
                height={320}
                loading="lazy"
                decoding="async"
                data-shown={index === shown ? "" : undefined}
              />
            ))}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Closing CTA with the headline with the
 * instant pill and rotating app capsule, platform row, and blue glass CTA.
 */
export default function ClosingCtaSection() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const [inView, setInView] = useState(false);
  const [steps, setSteps] = useState<number[]>([0, 0, 0]);

  // Only animate while the band is on screen.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const observer = new IntersectionObserver(([entry]) => {
      setInView(Boolean(entry?.isIntersecting));
    });
    observer.observe(section);

    return () => observer.disconnect();
  }, []);

  // Advance the visible app icons every 2.4s, one tile every 160ms.
  useEffect(() => {
    if (!inView) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const timeouts: number[] = [];
    const interval = window.setInterval(() => {
      for (let tile = 0; tile < 3; tile += 1) {
        timeouts.push(
          window.setTimeout(() => {
            setSteps((previous) => previous.map((value, index) => (index === tile ? value + 1 : value)));
          }, 160 * tile)
        );
      }
    }, 2400);

    return () => {
      window.clearInterval(interval);
      timeouts.forEach((timeout) => window.clearTimeout(timeout));
    };
  }, [inView]);

  // Simulated microphone levels for the pill bars.
  useEffect(() => {
    if (!inView) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    let last = 0;
    const start = performance.now();

    const tick = (now: number) => {
      if (now - last >= 32) {
        last = now;
        const time = (now - start) / 1000;

        barRefs.current.forEach((bar, index) => {
          if (!bar) return;
          const level = Math.max(
            0,
            Math.sin(time * 2.1 + index * 1.7) * 0.5 +
              Math.sin(time * 5.3 + index * 0.9) * 0.3 +
              Math.sin(time * 11.7 + index * 2.3) * 0.2
          );
          const height = 3.8 + 10 * Math.pow(level, 1.5);
          bar.style.height = `${height.toFixed(2)}px`;
          bar.style.opacity = `${(0.68 + 0.24 * level).toFixed(3)}`;
          bar.style.boxShadow = `0 0 ${(1.5 + 2 * level).toFixed(2)}px rgba(200,200,200,${(
            0.25 +
            0.15 * level
          ).toFixed(3)})`;
        });
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [inView]);

  return (
    <section ref={sectionRef} className="vd-closing" aria-labelledby="closing-title">
      <div className="vd-closing__inner">
        <h2 id="closing-title" className="vd-closing__title">
          <span>
            {"Speak "}
            <InstantPill barRefs={barRefs} />
          </span>
          <span>
            {"into your "}
            <AppCapsule steps={steps} />
            {" apps."}
          </span>
        </h2>

        <a href={CTA_HREF} className="vd-cta" data-size="cta">
          <span className="vd-cta__fit">
            <span className="vd-cta__sizer" aria-hidden="true">
              <WindowsGlyph />
              <span>Get started on Windows</span>
            </span>
            <span>
              <WindowsGlyph />
              <span>Start free on Windows</span>
            </span>
          </span>
        </a>
      </div>
    </section>
  );
}

