"use client";

import React, { useEffect, useRef } from "react";

const SOT_HTML = `<section id="stay-on-task" class="jsx-81ce0aeed2761d16 relative px-4 py-16 md:px-8 md:py-24 bg-transparent overflow-hidden"><div class="jsx-81ce0aeed2761d16 relative max-w-6xl mx-auto"><div class="jsx-81ce0aeed2761d16 grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center"><div class="jsx-81ce0aeed2761d16 flex justify-center order-2 lg:order-1"><div class="jsx-81ce0aeed2761d16 w-full max-w-lg aspect-video rounded-2xl overflow-hidden shadow-lg bg-gray-100"><div class="jsx-603730fb00e01a9f relative w-full h-full"><video src="/stayOnTaskDemo.mp4" poster="/stayOnTaskDemo-poster.webp" aria-label="A VoiceDesk reminder card on a Mac desktop, with the notch listening above it" muted="" loop="" playsInline="" preload="none" class="jsx-603730fb00e01a9f w-full h-full object-cover cursor-pointer "></video><button type="button" aria-label="Unmute videos" aria-pressed="false" class="jsx-603730fb00e01a9f absolute bottom-3 right-3 z-10 grid h-8 w-8 place-items-center rounded-full bg-black/25 text-white/80 opacity-40 backdrop-blur-sm transition-opacity duration-200 hover:opacity-100 focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/80"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"></path><path d="M23 9l-6 6"></path><path d="M17 9l6 6"></path></svg></button></div></div></div><div class="jsx-81ce0aeed2761d16 flex flex-col justify-center order-1 lg:order-2 text-center lg:text-left"><h2 class="jsx-81ce0aeed2761d16 section-title text-4xl md:text-5xl lg:text-6xl font-normal text-gray-900 mb-6 tracking-tight">Point anywhere <br class="jsx-81ce0aeed2761d16"/>on your screen.</h2><p class="jsx-81ce0aeed2761d16 text-lg md:text-xl text-gray-500 leading-relaxed max-w-xl mx-auto lg:mx-0 font-light md:mt-6">Your cursor is the context. No more explaining, just point and ask.</p></div></div></div></section>`;

export default function StayOnTaskSection() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const video = containerRef.current?.querySelector("video");
    if (video) {
      video.muted = true;
      video.playsInline = true;
      video.play().catch(() => {});
      video.addEventListener("click", () => {
        if (video.paused) video.play();
        else video.pause();
      });
    }
  }, []);

  return <div ref={containerRef} className="contents" dangerouslySetInnerHTML={{ __html: SOT_HTML }} />;
}
