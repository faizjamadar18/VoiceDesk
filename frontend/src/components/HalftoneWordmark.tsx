/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useRef, useState } from "react";
import "./halftone-wordmark.css";

const clamp = (val: number, min: number, max: number) => Math.min(max, Math.max(min, val));

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Performs one separable box-blur pass (horizontal then vertical) over a 2D Float32 grid.
 */
function boxBlurPass(src: Float32Array, tmp: Float32Array, dst: Float32Array, cols: number, rows: number, radius: number) {
  const win = radius * 2 + 1;

  for (let r = 0; r < rows; r++) {
    const rowOffset = r * cols;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      sum += src[rowOffset + clamp(k, 0, cols - 1)];
    }
    tmp[rowOffset] = sum / win;
    for (let c = 1; c < cols; c++) {
      const addIdx = clamp(c + radius, 0, cols - 1);
      const remIdx = clamp(c - radius - 1, 0, cols - 1);
      sum += src[rowOffset + addIdx] - src[rowOffset + remIdx];
      tmp[rowOffset + c] = sum / win;
    }
  }

  for (let c = 0; c < cols; c++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      sum += tmp[clamp(k, 0, rows - 1) * cols + c];
    }
    dst[c] = sum / win;
    for (let r = 1; r < rows; r++) {
      const addRow = clamp(r + radius, 0, rows - 1);
      const remRow = clamp(r - radius - 1, 0, rows - 1);
      sum += tmp[addRow * cols + c] - tmp[remRow * cols + c];
      dst[r * cols + c] = sum / win;
    }
  }
}

interface GridData {
  width: number;
  height: number;
  step: number;
  cols: number;
  rows: number;
  maxRadius: number;
  cov: Float32Array;
  halo: Float32Array;
}

/**
 * Samples the visible SVG wordmark/mark into a staggered grid and builds a 2-pass blurred halo field.
 */
function sampleGridCoverage(
  wrapper: HTMLElement,
  img: HTMLImageElement,
  dotsAcross: number,
  offscreen: HTMLCanvasElement
): GridData | null {
  const width = wrapper.clientWidth;
  const height = wrapper.clientHeight;
  if (width <= 0 || height <= 0 || !img.complete || img.naturalWidth === 0) {
    return null;
  }

  const step = Math.max(width / dotsAcross, 4) / Math.SQRT2;
  const cols = Math.ceil(width / step) + 1;
  const rows = Math.ceil(height / step) + 1;
  const pitch = step * Math.SQRT2;
  const maxRadius = pitch * 0.44;

  offscreen.width = cols;
  offscreen.height = rows;
  const offCtx = offscreen.getContext("2d", { willReadFrequently: true });
  if (!offCtx) return null;

  const wrapRect = wrapper.getBoundingClientRect();
  const imgRect = img.getBoundingClientRect();
  const dx = (imgRect.left - wrapRect.left) / step;
  const dy = (imgRect.top - wrapRect.top) / step;
  const dw = imgRect.width / step;
  const dh = imgRect.height / step;

  offCtx.clearRect(0, 0, cols, rows);
  if (dw > 0 && dh > 0) {
    offCtx.drawImage(img, dx, dy, dw, dh);
  }

  const pixels = offCtx.getImageData(0, 0, cols, rows).data;
  const total = cols * rows;
  const cov = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    cov[i] = pixels[i * 4 + 3] / 255;
  }

  const blurRadius = Math.max(1, Math.round(dotsAcross / 43));
  const halo = new Float32Array(total);
  const tmp = new Float32Array(total);
  const pass1 = new Float32Array(total);
  boxBlurPass(cov, tmp, pass1, cols, rows, blurRadius);
  boxBlurPass(pass1, tmp, halo, cols, rows, blurRadius);

  return { width, height, step, cols, rows, maxRadius, cov, halo };
}

/**
 * Interactive 45-degree halftone dot-matrix canvas rendering the V mark plus VoiceDesk
 * wordmark on desktop and a stacked lockup on mobile, with edge feathering for
 * borderless white-ground integration.
 */
export default function HalftoneWordmark() {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const desktopImgRef = useRef<HTMLImageElement | null>(null);
  const mobileImgRef = useRef<HTMLImageElement | null>(null);
  const [shouldInit, setShouldInit] = useState(false);

  // Defer canvas setup until the footer approaches the viewport.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setShouldInit(true);
          observer.disconnect();
        }
      },
      { rootMargin: "2000px" }
    );

    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!shouldInit) return;

    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    const desktopImg = desktopImgRef.current;
    const mobileImg = mobileImgRef.current;
    if (!wrapper || !canvas || !desktopImg || !mobileImg) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const offscreen = document.createElement("canvas");
    const desktopMedia = window.matchMedia("(min-width: 640px)");
    const motionMedia = window.matchMedia("(prefers-reduced-motion: reduce)");

    let grid: GridData | null = null;
    let rafId = 0;
    let lastDraw = 0;
    const startTime = performance.now();

    let h = motionMedia.matches ? 1 : 0;
    let targetHover = 0;
    let hoverStrength = 0;
    let targetX = 0;
    let targetY = 0;
    let pointerX = 0;
    let pointerY = 0;
    let hasPointerPos = false;

    const drawFrame = (timeSec: number, hVal: number, hoverVal: number) => {
      if (!grid) return;
      const { width, height, step, cols, rows, maxRadius, cov, halo } = grid;

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = getComputedStyle(wrapper).color || "rgb(15, 15, 15)";
      ctx.beginPath();

      const fieldIn = smoothstep(0, 0.45, hVal);
      const lettersIn = smoothstep(0.16, 0.68, hVal) * (0.55 + 0.45 * hoverVal);
      const waveCenter = -0.18 + 1.36 * hVal;
      const waveFade = 1 - smoothstep(0.76, 1, hVal);
      const phase = timeSec + 6 * hVal;
      const sigma = Math.max(60, 0.3 * height);
      const twoSigmaSq = 2 * sigma * sigma;

      for (let row = 0; row < rows; row++) {
        const y = row * step;
        const s = y / height;
        const topFade = smoothstep(0, desktopMedia.matches ? 0.28 : 0.1, s);
        const bottomFade = smoothstep(0, 0.1, 1 - s);
        const rowBase = row * cols;

        for (let col = row % 2; col < cols; col += 2) {
          const x = col * step;
          const nx = x / width;
          const sideFade = smoothstep(0, 0.095, nx) * smoothstep(0, 0.095, 1 - nx);
          const edgeAmbient = topFade * sideFade * bottomFade;

          const idx = rowBase + col;
          const c = cov[idx];
          const hl = halo[idx];

          const flow = clamp(
            0.5 +
              0.24 * Math.sin(nx * 7.2 + s * 4.1 + phase * 0.65) +
              0.16 * Math.cos(nx * 11.4 - s * 6.8 - phase * 0.48) +
              0.08 * Math.sin((nx + s) * 16 + phase * 0.9),
            0,
            1
          );

          let hover = 0;
          if (hoverVal > 0.002) {
            const dx = x - pointerX;
            const dy = y - pointerY;
            hover = hoverVal * Math.exp(-(dx * dx + dy * dy) / twoSigmaSq);
          }

          const wave = 0.22 * Math.exp(-Math.pow((nx - waveCenter) / 0.14, 2)) * waveFade;
          const bgTerm = fieldIn * (0.045 + 0.19 * flow);
          const ambient = (bgTerm + wave + 0.16 * hover) * edgeAmbient;

          const glyphCore = c * (0.82 + 0.18 * hover);
          const haloGlow = Math.max(0, hl - c * 0.48) * (0.28 + 0.18 * flow + 0.45 * hover);
          const letterTerm = lettersIn * (glyphCore + haloGlow * (1 - glyphCore));

          const intensity = clamp(letterTerm * bottomFade + ambient * (1 - letterTerm * 0.78), 0, 1);
          const radius = maxRadius * Math.pow(intensity, 0.72);
          if (radius < 0.25) continue;

          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, Math.PI * 2);
        }
      }

      ctx.fill();
    };

    const rebuildGrid = () => {
      const isDesktop = desktopMedia.matches;
      const activeImg = isDesktop ? desktopImg : mobileImg;
      const dotsAcross = isDesktop ? 220 : 96;
      const width = wrapper.clientWidth;
      const height = wrapper.clientHeight;
      if (width <= 0 || height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const sampled = sampleGridCoverage(wrapper, activeImg, dotsAcross, offscreen);
      if (sampled) {
        grid = sampled;
        if (motionMedia.matches) {
          drawFrame(0, 1, 0);
        } else {
          const rect = wrapper.getBoundingClientRect();
          const currentH = clamp((window.innerHeight - rect.top) / Math.max(rect.height, 1), 0, 1);
          h = Math.max(h, currentH);
          drawFrame((performance.now() - startTime) / 1000, h, hoverStrength);
        }
      }
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastDraw < 1000 / 30) return;
      lastDraw = now;

      if (!grid) return;
      const rect = wrapper.getBoundingClientRect();
      if (rect.top > window.innerHeight || rect.bottom < 0) return;

      const targetH = clamp((window.innerHeight - rect.top) / Math.max(rect.height, 1), 0, 1);
      h += (targetH - h) * 0.18;
      if (Math.abs(targetH - h) < 0.001) h = targetH;

      hoverStrength += (targetHover - hoverStrength) * 0.12;
      if (Math.abs(targetHover - hoverStrength) < 0.001) hoverStrength = targetHover;

      if (hasPointerPos) {
        pointerX += (targetX - pointerX) * 0.2;
        pointerY += (targetY - pointerY) * 0.2;
      }

      drawFrame((now - startTime) / 1000, h, hoverStrength);
    };

    const syncLoop = () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
      if (motionMedia.matches) {
        h = 1;
        hoverStrength = 0;
        drawFrame(0, 1, 0);
      } else {
        lastDraw = 0;
        rafId = requestAnimationFrame(tick);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || motionMedia.matches) return;
      const rect = wrapper.getBoundingClientRect();
      targetX = e.clientX - rect.left;
      targetY = e.clientY - rect.top;
      if (!hasPointerPos) {
        pointerX = targetX;
        pointerY = targetY;
        hasPointerPos = true;
      }
      targetHover = 1;
    };

    const onPointerLeave = () => {
      targetHover = 0;
    };

    const resizeObserver = new ResizeObserver(() => rebuildGrid());
    resizeObserver.observe(wrapper);

    desktopImg.addEventListener("load", rebuildGrid);
    mobileImg.addEventListener("load", rebuildGrid);
    wrapper.addEventListener("pointermove", onPointerMove, { passive: true });
    wrapper.addEventListener("pointerleave", onPointerLeave, { passive: true });

    const onMotionChange = () => {
      rebuildGrid();
      syncLoop();
    };
    motionMedia.addEventListener("change", onMotionChange);
    desktopMedia.addEventListener("change", rebuildGrid);

    rebuildGrid();
    syncLoop();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      desktopImg.removeEventListener("load", rebuildGrid);
      mobileImg.removeEventListener("load", rebuildGrid);
      wrapper.removeEventListener("pointermove", onPointerMove);
      wrapper.removeEventListener("pointerleave", onPointerLeave);
      motionMedia.removeEventListener("change", onMotionChange);
      desktopMedia.removeEventListener("change", rebuildGrid);
    };
  }, [shouldInit]);

  return (
    <div
      ref={wrapperRef}
      role="img"
      aria-label="VoiceDesk"
      className="vd-halftone"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="vd-halftone__canvas"
      />
      <img
        ref={desktopImgRef}
        src="/voicedesk-lockup-black.svg"
        alt=""
        aria-hidden="true"
        width={547}
        height={120}
        decoding="async"
        className="vd-halftone__img vd-halftone__img--desktop"
      />
      <img
        ref={mobileImgRef}
        src="/voicedesk-lockup-stacked.svg"
        alt=""
        aria-hidden="true"
        width={360}
        height={204}
        decoding="async"
        className="vd-halftone__img vd-halftone__img--mobile"
      />
    </div>
  );
}
