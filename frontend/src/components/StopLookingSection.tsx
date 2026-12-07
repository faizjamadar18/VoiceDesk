"use client";

import React, { useCallback, useEffect, useRef } from "react";
import { useInView, usePrefersReducedMotion } from "@/hooks/useInView";

const SL_HTML = `<section id="stop-looking" class="jsx-55b259de1c0db85f relative px-4 py-16 md:px-8 md:py-24 bg-transparent overflow-hidden"><div class="jsx-55b259de1c0db85f relative max-w-6xl mx-auto"><div class="jsx-55b259de1c0db85f grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center"><div class="jsx-55b259de1c0db85f flex justify-center order-2"><div class="jsx-55b259de1c0db85f w-full max-w-lg aspect-video rounded-2xl overflow-hidden shadow-lg"><div class="jsx-603730fb00e01a9f relative w-full h-full"><video src="/notch-demo.mp4?v=2" poster="/notch-demo-poster.webp?v=2" aria-label="VoiceDesk pulling up launch documents on request" muted="" loop="" playsInline="" preload="none" class="jsx-603730fb00e01a9f w-full h-full object-cover cursor-pointer "></video><div class="sl-caption dv-caption-slot pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-2 pb-3"><p class="dv-caption"><span aria-hidden="true" class="dv-quote">“</span><span style="--delay:0ms" class="dv-word">Find</span> <span style="--delay:80ms" class="dv-word">all</span> <span style="--delay:160ms" class="dv-word">documents</span> <span style="--delay:240ms" class="dv-word">for</span> <span style="--delay:320ms" class="dv-word">the</span> <span style="--delay:400ms" class="dv-word">Voice</span> <span style="--delay:480ms" class="dv-word">Desk</span> <span style="--delay:560ms" class="dv-word">v2</span> <span style="--delay:640ms" class="dv-word">launch</span><span aria-hidden="true" class="dv-quote">”</span></p></div></div></div></div><div class="jsx-55b259de1c0db85f flex flex-col justify-center order-1 text-center lg:text-left"><h2 class="jsx-55b259de1c0db85f section-title text-4xl md:text-5xl lg:text-6xl font-normal text-gray-900 mb-6 tracking-tight">Stop <span class="sl-word">looking<span class="sl-eyes-stage" aria-hidden="true"><span class="sl-eyes"><span class="sl-eyes-glyph">👀</span></span><svg class="sl-trail" viewBox="0 0 24 24" fill="none"><path class="sl-trail-stroke sl-trail-right" d="M25.5 10.4 C 28.5 10.9, 31 11.7, 33.5 12.9" pathLength="1"></path><path class="sl-trail-stroke sl-trail-left" d="M-1.5 10.4 C -4.5 10.9, -7 11.7, -9.5 12.9" pathLength="1"></path></svg></span></span> for <span style="transition:width 520ms cubic-bezier(0.22, 1, 0.36, 1) 50ms" class="jsx-55b259de1c0db85f relative inline-block h-[1.15em] whitespace-nowrap"><span aria-hidden="true" class="jsx-55b259de1c0db85f inline-flex h-[1.15em] items-center gap-[0.3em] opacity-0 pointer-events-none select-none">that file<span class="jsx-55b259de1c0db85f inline-block h-[0.85em] w-[0.85em]"></span></span><span aria-hidden="false" style="opacity:1;transform:translateY(0);filter:blur(0px);will-change:transform, opacity, filter;transition:transform 520ms cubic-bezier(0.22, 1, 0.36, 1) 50ms, opacity 300ms ease-out 50ms, filter 380ms ease-out 50ms" class="jsx-55b259de1c0db85f absolute left-0 top-0 flex w-max h-[1.15em] items-center gap-[0.3em]">that file<img src="/icons/fileExplorerApp.webp" alt="File Explorer" loading="lazy" style="transform:scale(1);transition:transform 460ms cubic-bezier(0.34, 1.56, 0.64, 1) 140ms" class="jsx-55b259de1c0db85f h-[0.85em] w-[0.85em] object-contain"/></span><span aria-hidden="true" style="opacity:0;transform:translateY(0.5em);filter:blur(6px);will-change:transform, opacity, filter;transition:none" class="jsx-55b259de1c0db85f absolute left-0 top-0 flex w-max h-[1.15em] items-center gap-[0.3em]">that email<img src="/icons/gmailApp.webp" alt="Gmail" loading="lazy" style="transform:scale(0.85);transition:none" class="jsx-55b259de1c0db85f h-[0.85em] w-[0.85em] object-contain"/></span><span aria-hidden="true" style="opacity:0;transform:translateY(0.5em);filter:blur(6px);will-change:transform, opacity, filter;transition:none" class="jsx-55b259de1c0db85f absolute left-0 top-0 flex w-max h-[1.15em] items-center gap-[0.3em]">that doc<img src="/icons/googleDriveApp.webp" alt="Google Drive" loading="lazy" style="transform:scale(0.85);transition:none" class="jsx-55b259de1c0db85f h-[0.85em] w-[0.85em] object-contain"/></span><span aria-hidden="true" style="opacity:0;transform:translateY(-0.5em);filter:blur(6px);will-change:transform, opacity, filter;transition:none" class="jsx-55b259de1c0db85f absolute left-0 top-0 flex w-max h-[1.15em] items-center gap-[0.3em]">that note<img src="/icons/notionApp.webp" alt="Notion" loading="lazy" style="transform:scale(0.85);transition:none" class="jsx-55b259de1c0db85f h-[0.85em] w-[0.85em] object-contain"/></span></span></h2><p class="jsx-55b259de1c0db85f text-lg md:text-xl text-gray-500 leading-relaxed max-w-xl mx-auto lg:mx-0 font-light">You know exactly what you&#x27;re looking for. You just don&#x27;t know where it is. Ask, and VoiceDesk pulls it up in seconds.</p></div></div></div></section>`;

const CAPTION_FROM = 2.8;
const CAPTION_TO = 10.4;

export default function StopLookingSection() {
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

  return <div ref={setContainer} className="contents" dangerouslySetInnerHTML={{ __html: SL_HTML }} />;
}
