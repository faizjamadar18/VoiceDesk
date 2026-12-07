"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useInView, usePrefersReducedMotion } from "@/hooks/useInView";

const SHAKE_THROTTLE_MS = 2300;
const CAPTION_FROM = 1.1;
const CAPTION_TO = 6.5;

const CAPTION_WORDS = [
  "Remind",
  "me",
  "to",
  "join",
  "the",
  "3",
  "PM",
  "team",
  "call",
];

/**
 * Third agent demo: a reminder the notch brings back at the right time.
 *
 * The tick loop runs while the heading is at least 40% visible. The handshake
 * plays the first time the heading reaches 90%, and again on hover, throttled
 * so the two triggers cannot stack.
 */
export default function AgentOnTaskSection() {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastShakeAt = useRef(0);
  const hasShakenOnView = useRef(false);
  const captionOnRef = useRef(false);

  const [shakeCount, setShakeCount] = useState(0);
  const [captionOn, setCaptionOn] = useState(false);

  const { inView: headingInView } = useInView(headingRef, { enterAt: 0.4 });
  const { inView: headingFullyVisible } = useInView(headingRef, {
    enterAt: 0.9,
  });
  const { inView: videoInView } = useInView(videoRef);
  const reducedMotion = usePrefersReducedMotion();

  const triggerShake = useCallback(() => {
    if (reducedMotion) return;
    const now = Date.now();
    if (now - lastShakeAt.current < SHAKE_THROTTLE_MS) return;
    lastShakeAt.current = now;
    setShakeCount((count) => count + 1);
  }, [reducedMotion]);

  useEffect(() => {
    if (!headingFullyVisible || hasShakenOnView.current || reducedMotion) return;
    hasShakenOnView.current = true;
    triggerShake();
  }, [headingFullyVisible, reducedMotion, triggerShake]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = true;
    video.playsInline = true;

    if (
      reducedMotion ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      video.pause();
      video.currentTime = 0;
      return;
    }

    if (videoInView) {
      video.currentTime = 0;
      video.play().catch(() => {
        video.muted = true;
        video.play().catch(() => {});
      });
    } else {
      video.pause();
    }
  }, [videoInView, reducedMotion]);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let frame = 0;
    const syncCaption = () => {
      const time = video.currentTime;
      const next = time >= CAPTION_FROM && time <= CAPTION_TO;
      if (next !== captionOnRef.current) {
        captionOnRef.current = next;
        setCaptionOn(next);
      }
      frame = requestAnimationFrame(syncCaption);
    };

    syncCaption();
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <section
      id="stay-on-task"
      className="jsx-81ce0aeed2761d16 relative px-4 py-16 md:px-8 md:py-24 bg-transparent overflow-hidden"
    >
      <div className="jsx-81ce0aeed2761d16 relative max-w-6xl mx-auto">
        <div className="jsx-81ce0aeed2761d16 grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center">
          <div className="jsx-81ce0aeed2761d16 flex justify-center order-2">
            <div className="jsx-81ce0aeed2761d16 w-full max-w-lg aspect-video rounded-2xl overflow-hidden shadow-lg bg-gray-100">
              <div className="jsx-603730fb00e01a9f relative w-full h-full">
                <video
                  ref={videoRef}
                  src="/notch-demo-reminder-team-call.mp4"
                  poster="/notch-demo-reminder-team-call-poster.webp"
                  aria-label="A VoiceDesk reminder card on a desktop, with the notch listening above it"
                  muted
                  loop
                  playsInline
                  preload="none"
                  className="jsx-603730fb00e01a9f w-full h-full object-cover cursor-pointer"
                  onClick={togglePlayback}
                />
                <div
                  className={`sl-caption dv-caption-slot pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-2 pb-3${
                    captionOn ? " is-on" : ""
                  }`}
                >
                  <p className="dv-caption">
                    <span aria-hidden="true" className="dv-quote">
                      “
                    </span>
                    {CAPTION_WORDS.map((word, index) => (
                      <Fragment key={`${word}-${index}`}>
                        <span
                          className="dv-word"
                          style={
                            {
                              "--delay": `${index * 80}ms`,
                            } as CSSProperties
                          }
                        >
                          {word}
                        </span>
                        {index < CAPTION_WORDS.length - 1 ? " " : null}
                      </Fragment>
                    ))}
                    <span aria-hidden="true" className="dv-quote">
                      ”
                    </span>
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="jsx-81ce0aeed2761d16 flex flex-col justify-center order-1 text-center lg:text-left">
            <h2
              ref={headingRef}
              onMouseEnter={triggerShake}
              className={`jsx-81ce0aeed2761d16 section-title text-4xl md:text-5xl lg:text-6xl font-normal text-gray-900 mb-6 tracking-tight${
                shakeCount > 0 ? " is-shaking" : ""
              }`}
            >
              Agent{" "}
              <span className="sot-word">
                keeps you
                <span
                  key={shakeCount}
                  className="sot-shake-stage"
                  aria-hidden="true"
                >
                  <span className="sot-shake">
                    <span className="sot-shake-glyph">🤝</span>
                  </span>
                </span>
              </span>{" "}
              <br className="jsx-81ce0aeed2761d16" />
              on{" "}
              <span
                className={`jsx-81ce0aeed2761d16 sot-tick-anchor${
                  headingInView ? " is-live" : ""
                }`}
              >
                task.
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  className="jsx-81ce0aeed2761d16 sot-tick"
                >
                  <g className="jsx-81ce0aeed2761d16 sot-tick-mark">
                    <rect
                      x="3.4"
                      y="4.6"
                      width="15.8"
                      height="15.8"
                      className="jsx-81ce0aeed2761d16 sot-tick-box"
                    />
                    <path
                      d="M6.8 13 L10.6 17.2 L22.4 3.2"
                      className="jsx-81ce0aeed2761d16 sot-tick-check"
                    />
                  </g>
                  <g className="jsx-81ce0aeed2761d16 sot-tick-bits">
                    <circle
                      r="0.9"
                      style={{ "--dx": 1, "--dy": -1, "--i": 0 } as CSSProperties}
                      className="jsx-81ce0aeed2761d16"
                    />
                    <circle
                      r="0.7"
                      style={
                        { "--dx": 1.35, "--dy": -0.1, "--i": 2 } as CSSProperties
                      }
                      className="jsx-81ce0aeed2761d16"
                    />
                    <circle
                      r="0.8"
                      style={
                        { "--dx": 0.3, "--dy": -1.3, "--i": 1 } as CSSProperties
                      }
                      className="jsx-81ce0aeed2761d16"
                    />
                    <circle
                      r="0.58"
                      style={
                        {
                          "--dx": 1.2,
                          "--dy": -0.72,
                          "--i": 3,
                        } as CSSProperties
                      }
                      className="jsx-81ce0aeed2761d16"
                    />
                    <circle
                      r="0.62"
                      style={
                        {
                          "--dx": -0.25,
                          "--dy": -1.1,
                          "--i": 2,
                        } as CSSProperties
                      }
                      className="jsx-81ce0aeed2761d16"
                    />
                    <circle
                      r="0.5"
                      style={
                        {
                          "--dx": 0.72,
                          "--dy": -1.45,
                          "--i": 4,
                        } as CSSProperties
                      }
                      className="jsx-81ce0aeed2761d16"
                    />
                  </g>
                </svg>
              </span>
            </h2>
            <p className="jsx-81ce0aeed2761d16 text-lg md:text-xl text-gray-500 leading-relaxed max-w-xl mx-auto lg:mx-0 font-light md:mt-6">
              Say it once and let it go. VoiceDesk keeps track of the task and
              brings it back at the right time, so nothing sits in your head.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
