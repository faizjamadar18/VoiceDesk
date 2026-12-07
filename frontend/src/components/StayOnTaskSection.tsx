"use client";

import React, { useCallback, useEffect, useRef } from "react";
import { useInView, usePrefersReducedMotion } from "@/hooks/useInView";

const SOT_HTML = `<section id="point-anywhere" class="jsx-81ce0aeed2761d16 relative px-4 py-16 md:px-8 md:py-24 bg-transparent overflow-hidden"><div class="jsx-81ce0aeed2761d16 relative max-w-6xl mx-auto"><div class="jsx-81ce0aeed2761d16 grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center"><div class="jsx-81ce0aeed2761d16 flex justify-center order-2 lg:order-1"><div class="jsx-81ce0aeed2761d16 w-full max-w-lg aspect-video rounded-2xl overflow-hidden shadow-lg bg-gray-100"><div class="jsx-603730fb00e01a9f relative w-full h-full"><video src="/stayOnTaskDemo.mp4?v=3" poster="/stayOnTaskDemo-poster.webp?v=3" aria-label="Pointing at a LinkedIn profile and asking VoiceDesk about it" muted="" loop="" playsInline="" preload="none" class="jsx-603730fb00e01a9f w-full h-full object-cover cursor-pointer "></video><div class="sl-caption dv-caption-slot pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-2 pb-3"><p class="dv-caption"><span aria-hidden="true" class="dv-quote">“</span><span style="--delay:0ms" class="dv-word">Can</span> <span style="--delay:90ms" class="dv-word">you</span> <span style="--delay:180ms" class="dv-word">pull</span> <span style="--delay:270ms" class="dv-word">up</span> <span style="--delay:360ms" class="dv-word">his</span> <span style="--delay:450ms" class="dv-word">linkedin</span> <span style="--delay:540ms" class="dv-word">account</span><span aria-hidden="true" class="dv-quote">”</span></p></div></div></div></div><div class="jsx-81ce0aeed2761d16 flex flex-col justify-center order-1 lg:order-2 text-center lg:text-left"><h2 class="jsx-81ce0aeed2761d16 section-title text-4xl md:text-5xl lg:text-6xl font-normal text-gray-900 mb-6 tracking-tight">Point anywhere <br class="jsx-81ce0aeed2761d16"/>on your screen.</h2><p class="jsx-81ce0aeed2761d16 text-lg md:text-xl text-gray-500 leading-relaxed max-w-xl mx-auto lg:mx-0 font-light md:mt-6">Your cursor is the context. No more explaining, just point and ask.</p></div></div></div></section>`;

const CAPTION_FROM = 0.95;
const CAPTION_TO = 9.5;

export default function StayOnTaskSection() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const { inView } = useInView(videoRef);
  const reducedMotion = usePrefersReducedMotion();

  const setContainer = useCallback((node: HTMLDivElement | null) => {
    containerRef.current = node;
    videoRef.current = node?.querySelector("video") ?? null;
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = true;
    video.playsInline = true;

    const onClick = () => {
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    };
    video.addEventListener("click", onClick);

    const caption = containerRef.current?.querySelector(".sl-caption");
    let frame = 0;
    const syncCaption = () => {
      const time = video.currentTime;
      caption?.classList.toggle("is-on", time >= CAPTION_FROM && time <= CAPTION_TO);
      frame = requestAnimationFrame(syncCaption);
    };
    syncCaption();

    return () => {
      cancelAnimationFrame(frame);
      video.removeEventListener("click", onClick);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (
      reducedMotion ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      video.pause();
      video.currentTime = 0;
      return;
    }

    if (inView) {
      video.currentTime = 0;
      video.play().catch(() => {
        video.muted = true;
        video.play().catch(() => {});
      });
    } else {
      video.pause();
    }
  }, [inView, reducedMotion]);

  return <div ref={setContainer} className="contents" dangerouslySetInnerHTML={{ __html: SOT_HTML }} />;
}
