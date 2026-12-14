/*
 * VoiceOS notch stylesheet - VERBATIM EXTRACT.
 *
 * Source: VoiceOS 0.1.40 `app.asar` -> `out/renderer/assets/index-BKi3REhQ.js`,
 * `function getAgentNotchStyleSheet(transitionMs, easing)` (line 263864), which
 * the `AgentNotch` React root injects into a <style> tag in its own
 * BrowserWindow (line 271332). Reproduced here without modification so the
 * notch renders byte-for-byte identically; the only values that vary at runtime
 * are the original function's two parameters.
 *
 * Do not reformat, reorder, or "clean up" the rules below. Several transitions
 * are load-bearing (the surface silhouette morph, the card present/exit clocks)
 * and are kept in lockstep with the geometry table in `geometry.ts`.
 */
export function getVoiceOsNotchStyleSheet(transitionMs: number, easing: string): string {
  return `
        html, body, #app, #root {
          margin: 0;
          padding: 0;
          background: transparent !important;
          overflow: hidden;
          height: 100vh;
          width: 100vw;
          cursor: default;
          color: rgba(255,255,255,0.92);
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text",
            "Helvetica Neue", Helvetica, Arial, sans-serif;
          -webkit-font-smoothing: antialiased;
        }
        /* Native scrollbar-width/color rules on integration content override
           WebKit scrollbar styling. Enforce the notch's chrome-free scrolling
           for both APIs. Inline tables opt back in below for discoverability. */
        * { scrollbar-width: none !important; }
        ::-webkit-scrollbar { display: none !important; }
        @keyframes agent-notch-fade-in {
          from { opacity: 0; transform: translate(-50%, -6px); }
          to { opacity: 1; transform: translate(-50%, 0); }
        }
        /* Lightweight entrance for the Chromium fallback. Native Liquid Glass
           clips foreground and material with one path, so no renderer
           animation shares the AppKit contour timeline. Never blur this
           wrapper: it holds every prompt, response, orb, and control. */
        @keyframes agent-notch-content-focus-in {
          0% {
            opacity: 0.78;
          }
          100% {
            opacity: 1;
          }
        }
        .agent-notch-content-focus-layer {
          animation: agent-notch-content-focus-in ${transitionMs}ms ${easing};
          will-change: auto;
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-content-focus-layer {
            animation: none;
            opacity: 1;
          }
        }
        @keyframes agent-notch-shimmer {
          0% { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }
        @keyframes agent-notch-tool-pulse {
          0%, 100% { opacity: 0.78; transform: scale(0.96); }
          50% { opacity: 1; transform: scale(1); }
        }
        @keyframes voiceosHandsFreePulse {
          0%, 100% { opacity: 0.55; transform: scale(0.85); }
          50% { opacity: 1; transform: scale(1.15); }
        }
        /* Continuous rotation for the hands-free "processing" spinner that
           replaces the lock icon while the agent is thinking / answering. */
        @keyframes voiceosHandsFreeSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        /* Cloud sphere keyframes — driven by background-position so the
           cloud texture appears to drift across the orb. Kept in this
           inline style block because the AgentNotch is loaded in its
           own Electron BrowserWindow, separate from the Pill where the
           original keyframes are declared. */
        .cloud-viewport {
          background-position: 90% 100%;
          background-repeat: no-repeat;
          background-size: 120% 120%;
          border-radius: 50%;
          width: 100%;
          height: 100%;
          overflow: hidden;
        }
        @keyframes cloud-sphere-drift {
          0%   { background-position: 10% 40%; }
          33%  { background-position: 90% 55%; }
          66%  { background-position: 50% 30%; }
          100% { background-position: 10% 40%; }
        }
        @keyframes cloud-sphere-spin {
          0%   { background-position: 0% 45%; }
          50%  { background-position: 100% 45%; }
          100% { background-position: 0% 45%; }
        }
        /* Subtle "speaking" pulse for the agent voice sphere. A small,
           slightly irregular scale wobble so the orb reads as actively
           talking while the agent voice plays — without the literal
           waveform bars. Applied only while the agent is speaking. */
        @keyframes cloud-sphere-speak {
          0%, 100% { transform: scale(1); }
          22%      { transform: scale(1.05); }
          45%      { transform: scale(0.99); }
          68%      { transform: scale(1.035); }
          85%      { transform: scale(1.0); }
        }
        /* Soft pulse for the idle-hover voice avatar's glow halo. The
           halo breathes between two intensities so the orb reads as a
           "live" voice identity mark rather than a static dot. */
        @keyframes agent-notch-voice-avatar-pulse {
          0%, 100% { opacity: 0.65; transform: scale(0.96); }
          50%      { opacity: 1;    transform: scale(1.04); }
        }
        @keyframes agent-notch-voice-avatar-pulse-speaking {
          0%, 100% { opacity: 0.72; transform: scale(0.98); }
          50%      { opacity: 1;    transform: scale(1.07); }
        }
        @keyframes agent-notch-context-in {
          from { opacity: 0; transform: translateY(-4px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        /* Attachment tiles/chips pop in from slightly small + low, the way new
           thumbnails settle into the macOS compose accessory. */
        @keyframes agent-notch-attachment-in {
          from { opacity: 0; transform: translateY(3px) scale(0.86); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        /* A Create Prompt gesture capture LANDING in the notch: the flying
           card just arrived from the screen, so the chip pops with overshoot
           and a brief VoiceOS-blue edge light that reads as the card being
           absorbed. The light is deliberately TIGHT — a thin rim plus a short
           blur with no spread (Jonah 2026-08-26: the old 14px/3px halo "was
           too much, it overflows everywhere"), so it hugs the thumbnail
           instead of washing over its neighbours. Every keyframe carries the
           tile's own hairline inset ring so the border doesn't flicker off
           while the animation owns box-shadow. */
        @keyframes agent-notch-chip-land {
          0% {
            opacity: 0;
            transform: translateY(-6px) scale(0.5);
            box-shadow:
              inset 0 0 0 1px rgba(255, 255, 255, 0.14),
              0 0 0 0 hsla(214, 100%, 62%, 0);
          }
          55% {
            opacity: 1;
            box-shadow:
              inset 0 0 0 1px hsla(214, 100%, 72%, 0.34),
              0 0 5px 0 hsla(214, 100%, 62%, 0.22);
          }
          100% {
            opacity: 1;
            transform: translateY(0) scale(1);
            box-shadow:
              inset 0 0 0 1px rgba(255, 255, 255, 0.14),
              0 0 0 0 hsla(214, 100%, 62%, 0);
          }
        }
        /* One block-level opacity reveal replaces the old animated span per
           word. It preserves a soft entrance without multiplying style/layout
           work during the contour morph. */
        @keyframes vos-content-reveal {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
        .vos-answer-reveal,
        .vos-prompt-reveal {
          animation: vos-content-reveal 180ms
            cubic-bezier(0.22, 0.61, 0.36, 1) both;
        }
        @media (prefers-reduced-motion: reduce) {
          .vos-answer-reveal,
          .vos-prompt-reveal {
            animation: none;
            opacity: 1;
          }
        }
        /* Spoken-reply karaoke (SpokenReplyLine): the agent's spoken line sits
           above the answer and each word brightens as the voice reaches it —
           dim resting state, near-white once spoken. Color-only transition so
           nothing reflows as words light up. */
        .agent-notch-spoken-word {
          color: rgba(255, 255, 255, 0.38);
          transition: color 160ms ease-out;
        }
        .agent-notch-spoken-word-lit {
          color: rgba(255, 255, 255, 0.97);
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-spoken-word {
            transition: none;
          }
        }
        @keyframes agent-notch-attachment-feedback-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        /* "Copied to clipboard" notice: drops in over the TOP of the reply card
           (fade + slide down). Green check inside it pops + draws (below). */
        .agent-notch-copied-notice {
          animation: agent-notch-notice-drop 260ms
            cubic-bezier(0.2, 0.9, 0.3, 1.1) both;
        }
        @keyframes agent-notch-notice-drop {
          from { opacity: 0; transform: translateY(-8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-copied-notice {
            animation: none;
            opacity: 1;
            transform: none;
          }
        }
        /* ============== Floating Copy button (staged prompt + reply cards) ==============
           Small and quiet (Jonah 2026-08-25: "smaller… white, plain… sleek" —
           NO green anywhere and no pulse/pop theater; that same-day
           experiment is dead, don't bring it back): a compact white CTA with
           a clipboard glyph that morphs into a subdued translucent "Copied"
           chip. The only motion beyond the state morph is the little white
           check drawing itself in. */
        .agent-notch-copy-btn {
          position: absolute;
          right: 10px;
          bottom: 10px;
          z-index: 5;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          appearance: none;
          border: none;
          margin: 0;
          padding: 5px 10px;
          border-radius: 8px;
          font-family: inherit;
          font-size: 12px;
          font-weight: 500;
          line-height: 1.3;
          background-color: #fff;
          color: #0b0b0c;
          cursor: pointer;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
          transition:
            background-color 180ms ease,
            color 180ms ease,
            box-shadow 180ms ease,
            transform 150ms ease,
            opacity 160ms ease;
        }
        .agent-notch-copy-btn:hover:not(:disabled):not(.agent-notch-copy-btn-copied) {
          transform: translateY(-1px);
        }
        .agent-notch-copy-btn:active:not(:disabled):not(.agent-notch-copy-btn-copied) {
          transform: translateY(0) scale(0.97);
        }
        .agent-notch-copy-btn:disabled {
          opacity: 0.55;
          cursor: default;
        }
        .agent-notch-copy-btn-copied {
          background-color: rgba(255, 255, 255, 0.09);
          color: rgba(255, 255, 255, 0.85);
          cursor: default;
          box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
        }
        /* Fixed 11px icon slot so the clipboard→check swap never shifts the
           label. */
        .agent-notch-copy-icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 11px;
          height: 11px;
          flex: none;
        }
        .agent-notch-copy-check {
          color: rgba(255, 255, 255, 0.9);
        }
        .agent-notch-copy-check path {
          stroke-dasharray: 24;
          stroke-dashoffset: 24;
          animation: agent-notch-check-draw 220ms ease-out both;
        }
        @keyframes agent-notch-check-draw {
          to { stroke-dashoffset: 0; }
        }
        .agent-notch-copy-label {
          white-space: nowrap;
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-copy-check path {
            animation: none;
            stroke-dashoffset: 0;
          }
        }
        /* Confirmation / weather / stock cards are SHARED with the Pill, where
           they animate in via \`agent-fade-in\`. That keyframe was only declared
           in the Pill's stylesheet, so in the notch's SEPARATE BrowserWindow the
           cards had no entrance at all — they snapped in at full size while the
           surface grew around them, which read as clunky (worst on the tall
           iMessage card). Ship the notch its own copy so every card fades in as
           originally designed. */
        @keyframes agent-fade-in {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
        /* Whole-card "presentation": the inline result card scales up gently
           from the top as the notch surface grows to fit it, so the panel reads
           as ONE cohesive Apple-style expand instead of a static sheet being
           curtain-revealed by the growing surface. Runs on the SAME clock
           (duration + easing) as the surface size transition so the card and the
           surface land together. transform-origin is top-center because the
           surface grows downward from the hardware notch. NB: a transform here
           is purely visual — the notch measures the body via the ANCESTOR's
           getBoundingClientRect (layout size), so the scale does NOT perturb the
           surface height target. */
        @keyframes agent-notch-card-present {
          from { opacity: 0; transform: scale(0.965); }
          to { opacity: 1; transform: scale(1); }
        }
        .agent-notch-card-present {
          animation: agent-notch-card-present ${transitionMs}ms ${easing} both;
          transform-origin: top center;
        }
        .agent-notch-card-present > *:first-child,
        .agent-notch-card-present p:first-child {
          margin-top: 0 !important;
        }
        .agent-notch-card-present > *:last-child,
        .agent-notch-card-present p:last-child {
          margin-bottom: 0 !important;
        }
        .agent-notch-response-error {
          padding: 10px 16px 12px !important;
          color: rgba(255, 255, 255, 0.95);
          font-size: 15px;
          line-height: 22px;
        }
        .agent-notch-response-error .vos-answer-reveal {
          color: rgba(255, 255, 255, 0.92);
        }
        /* Outgoing-turn exit: when a follow-up question displaces a still-visible
           previous result, the old prompt + answer are rendered in an absolute
           overlay (excluded from height measurement) that dissolves on the SAME
           ${transitionMs}ms clock as the surface shrinks. Because the overlay
           contributes 0 to the measured body, the surface retargets to the new
           prompt in one frame and the old content fades out on top — so
           old-out, new-in, and the height shrink land as one coordinated motion
           instead of three separate steps. transform-origin top-center matches
           the card entrance so it leaves from the same anchor. */
        @keyframes agent-notch-result-exit {
          0% { opacity: 1; transform: translateY(0) scale(1); }
          100% { opacity: 0; transform: translateY(-4px) scale(0.985); }
        }
        .agent-notch-result-exit {
          animation: agent-notch-result-exit ${transitionMs}ms ${easing} both;
          transform-origin: top center;
          will-change: opacity, transform;
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-result-exit {
            animation: none;
            opacity: 0;
          }
        }
        @keyframes agent-notch-icon-shimmer {
          0%, 100% {
            opacity: 0.78;
            filter: brightness(0.96) saturate(0.98);
          }
          50% {
            opacity: 1;
            filter: brightness(1.12) saturate(1.04);
          }
        }
        @keyframes agent-notch-tag-breathe {
          0%, 100% {
            background: rgba(255, 255, 255, 0.08);
          }
          50% {
            background: rgba(255, 255, 255, 0.13);
          }
        }
        /* Dot shown when the notch is collapsed while a confirmation card is
           still waiting for approval. A pending confirmation is a "needs your
           input" cue, not an error, so it uses the same blue as the parked
           response dot rather than an alarming red. */
        .agent-notch-parked-confirm-dot {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          background: #3b82f6;
          box-shadow: 0 0 0 1px rgba(255,255,255,0.2),
            0 0 2px rgba(59,130,246,0.3);
        }
        /* Compact observable activity tags shown directly beneath the user
           message. Running integrations breathe; completed integrations stay
           visible with a small checkmark. */
        .agent-notch-activity {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          /* Lives in the SAME below-answer slot as the Sources control, so it
             carries the identical 16px horizontal inset — the running tag and the
             settled Sources button share one left edge, and the completion swap
             reads as an in-place morph rather than a sideways jump. The 16px
             puts the chips on the TEXT grid (answer/prompt text), not the
             container edge — a flush-left variant was tried and rejected, so
             keep the inset. Vertical spacing is owned by the body's 12px
             inter-row flex gap. */
          padding: 0 16px;
          pointer-events: none;
        }
        .agent-notch-activity-tag {
          position: relative;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          min-width: 0;
          height: 28px;
          padding: 4px 11px 4px 8px;
          flex-shrink: 0;
          border-radius: 999px;
          /* No border — just a soft, slightly-visible frosted fill so the pill
             reads as a quiet Apple-style chip rather than an outlined tag. */
          background: rgba(255, 255, 255, 0.08);
          color: rgba(255, 255, 255, 0.78);
          box-sizing: border-box;
          /* Smoothly settle the fill/text when the step flips running → done
             (the breathe animation releases and this transition carries the fill
             down to the calmer is-done value). */
          transition: background 240ms ease, color 240ms ease;
          animation: agent-notch-context-in 220ms cubic-bezier(0.16, 1, 0.3, 1)
            both;
        }
        .agent-notch-activity-tag.is-running {
          /* Clip the loading sheen below to the pill's rounded shape — scoped to
             the running state so the done tag never clips its check's blur halo. */
          overflow: hidden;
          animation:
            agent-notch-context-in 220ms cubic-bezier(0.16, 1, 0.3, 1) both,
            agent-notch-tag-breathe 2.2s ease-in-out infinite;
        }
        /* Slight loading shimmer: a soft band of light sweeps across the pill
           while the tool is still working, then rests off the edge for a beat
           before the next pass — a quiet "still loading" cue over the bg breathe. */
        .agent-notch-activity-tag.is-running::after {
          content: "";
          position: absolute;
          top: 0;
          bottom: 0;
          left: 0;
          width: 55%;
          pointer-events: none;
          background: linear-gradient(
            100deg,
            transparent 0%,
            rgba(255, 255, 255, 0.13) 50%,
            transparent 100%
          );
          transform: translateX(-180%);
          animation: agent-notch-tag-shimmer 2.6s ease-in-out infinite;
        }
        @keyframes agent-notch-tag-shimmer {
          0% { transform: translateX(-180%); }
          55%, 100% { transform: translateX(420%); }
        }
        .agent-notch-activity-tag.is-done {
          background: rgba(255, 255, 255, 0.06);
          color: rgba(255, 255, 255, 0.56);
        }
        .agent-notch-activity-tag-icon {
          width: 14px;
          height: 14px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          animation: agent-notch-icon-shimmer 2.6s ease-in-out infinite;
        }
        .agent-notch-activity-tag.is-done .agent-notch-activity-tag-icon {
          animation: none;
          opacity: 0.72;
        }
        .agent-notch-activity-tag-icon img,
        .agent-notch-activity-tag-icon svg {
          display: block;
        }
        .agent-notch-activity-tag-label {
          font-size: 11.5px;
          line-height: 1;
          font-weight: 560;
          letter-spacing: -0.01em;
          color: rgba(255, 255, 255, 0.74);
        }
        .agent-notch-activity-tag.is-done .agent-notch-activity-tag-label {
          color: rgba(255, 255, 255, 0.5);
        }
        .agent-notch-activity-tag-check {
          width: 10px;
          height: 10px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          color: rgba(255, 255, 255, 0.58);
          margin-left: -2px;
          /* When a step finishes, the check mounts and plays this in: it blurs
             into focus while its width (and the negative margin that cancels the
             flex gap) grows from 0, which pushes the pill's right edge out — so
             the pill visibly expands to make room for the check. The spring
             easing overshoots slightly and settles, giving that expansion a
             damped, springy feel rather than a linear slide. */
          animation: agent-notch-tag-check-in 460ms
            cubic-bezier(0.34, 1.56, 0.64, 1) both;
        }
        @keyframes agent-notch-tag-check-in {
          from {
            opacity: 0;
            width: 0;
            margin-left: -6px;
            filter: blur(5px);
          }
          to {
            opacity: 1;
            width: 10px;
            margin-left: -2px;
            filter: blur(0px);
          }
        }
        .agent-notch-activity-dot {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          background: currentColor;
          display: inline-block;
        }
        .agent-notch-activity-tag-icon .agent-notch-activity-dot {
          width: 8px;
          height: 8px;
        }
        .agent-notch-activity-tag.is-running .agent-notch-activity-dot {
          box-shadow: 0 0 8px rgba(255, 255, 255, 0.24);
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-activity-tag,
          .agent-notch-activity-tag.is-running,
          .agent-notch-activity-tag-icon,
          .agent-notch-activity-tag-check {
            animation: none;
          }
          .agent-notch-activity-tag.is-running::after {
            display: none;
          }
        }
        @keyframes agent-notch-response-in {
          from {
            opacity: 0;
            transform: translate(-50%, -6px) scale(var(--agent-notch-widget-scale, 1));
          }
          to {
            opacity: 1;
            transform: translate(-50%, 0) scale(var(--agent-notch-widget-scale, 1));
          }
        }
        /* Entry animation for the inner styled card. The outer wrapper
           handles centering + the optional scale-down, so this keyframe
           only needs to slide + fade the card itself — no horizontal
           translate / scale to bake in. */
        @keyframes agent-notch-response-card-in {
          from {
            opacity: 0;
            transform: translateY(-6px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .agent-notch-source-pill,
        .agent-notch-source-pill::before,
        .agent-notch-source-pill::after {
          border-radius: 9999px !important;
          -webkit-clip-path: inset(0 round 9999px);
          clip-path: inset(0 round 9999px);
          -electron-corner-smoothing: none;
        }
        .agent-notch-context-stack,
        .agent-notch-context-row,
        .agent-notch-context-tile,
        .agent-notch-context-chip,
        .agent-notch-context-thumb,
        .agent-notch-context-remove,
        .agent-notch-attach-button,
        .agent-notch-attachment-feedback,
        .agent-notch-response-widget {
          -electron-corner-smoothing: system-ui;
        }
        /* Selected-text context chips (see selection-chip.tsx). Box, label and
           remove badge are drawn inline because the entrance stagger is
           per-item; only the hover state inline styles cannot express lives
           here. */
        .agent-notch-context-remove:hover {
          background: rgba(255,255,255,0.18);
          color: rgba(255,255,255,0.8);
        }
        /* Ghosted action buttons inside the notch band (screenshot,
           upload, type). The pattern is "no chrome at rest, soft
           background on hover" so the notch reads as one continuous
           dark surface with discoverable glyphs on top of it — instead
           of three pills bolted onto a pill. Matches the visual
           language of ChatGPT's compact overlay, Apple Intelligence,
           and the system Spotlight controls. */
        .agent-notch-attach-button {
          width: 26px;
          height: 26px;
          border: none;
          border-radius: 999px;
          padding: 0;
          background: transparent;
          color: rgba(255, 255, 255, 0.62);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: background 140ms ease, color 140ms ease,
            transform 100ms ease;
        }
        .agent-notch-attach-button:hover {
          background: rgba(255, 255, 255, 0.10);
          color: rgba(255, 255, 255, 0.98);
        }
        .agent-notch-attach-button:active {
          background: rgba(255, 255, 255, 0.16);
          transform: scale(0.93);
        }
        .agent-notch-response-minimize,
        .agent-notch-request-cancel {
          -webkit-app-region: no-drag;
          position: absolute;
          top: -0.5px;
          right: 0;
          width: 23px;
          height: 23px;
          padding: 0;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: none;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.10);
          color: rgba(255, 255, 255, 0.90);
          font: inherit;
          font-size: 11px;
          font-weight: 500;
          line-height: 1;
          cursor: pointer;
          pointer-events: auto;
          transition: background 140ms ease, color 140ms ease;
        }
        .agent-notch-request-cancel:hover,
        .agent-notch-request-cancel:focus-visible {
          background: rgba(255, 255, 255, 0.16);
          color: #fff;
        }
        .agent-notch-response-minimize:focus-visible,
        .agent-notch-request-cancel:focus-visible {
          outline: 2px solid rgba(255, 255, 255, 0.80);
          outline-offset: 2px;
        }
        .agent-notch-request-cancel:active {
          background: rgba(255, 255, 255, 0.24);
        }
        .agent-notch-hands-free-cancel {
          -webkit-app-region: no-drag;
          position: absolute;
          inset: 0;
          padding: 0;
          border: 0;
          background: transparent;
          display: flex;
          align-items: center;
          justify-content: flex-end;
          cursor: pointer;
          pointer-events: auto;
          transition: opacity 160ms ease;
        }
        .agent-notch-hands-free-cancel-lock {
          opacity: 1;
          transition: opacity 140ms ease;
        }
        .agent-notch-hands-free-cancel-close {
          position: absolute;
          right: 0;
          opacity: 0;
          transition: opacity 140ms ease;
        }
        .agent-notch-hands-free-cancel:hover .agent-notch-hands-free-cancel-lock,
        .agent-notch-hands-free-cancel:focus-visible .agent-notch-hands-free-cancel-lock {
          opacity: 0;
        }
        .agent-notch-hands-free-cancel:hover .agent-notch-hands-free-cancel-close,
        .agent-notch-hands-free-cancel:focus-visible .agent-notch-hands-free-cancel-close {
          opacity: 1;
        }
        .agent-notch-hands-free-cancel:focus-visible {
          outline: 2px solid rgba(255, 255, 255, 0.80);
          outline-offset: 2px;
          border-radius: 4px;
        }
        .agent-notch-response-minimize {
          width: auto;
          padding: 0 8px;
          border-radius: 999px;
          white-space: nowrap;
          background: rgba(255, 255, 255, 0.15);
          color: white;
          transition: background 0.15s ease;
        }
        .agent-notch-response-minimize:hover,
        .agent-notch-response-minimize:focus-visible {
          background: rgba(255, 255, 255, 0.3);
        }
        .agent-notch-voice-toggle-button {
          -webkit-app-region: no-drag;
          width: 28px;
          height: 28px;
          padding: 0;
          border: none;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          background: transparent;
          color: inherit;
          cursor: inherit;
          outline: none;
        }
        /* Bridge the gap so moving from the sphere onto its switch keeps
           the hover control visible and clickable. */
        .agent-notch-voice-control[data-enabled="true"]::after {
          content: "";
          position: absolute;
          left: 28px;
          top: 0;
          width: 4px;
          height: 100%;
        }
        .agent-notch-voice-switch {
          -webkit-app-region: no-drag;
          position: absolute;
          left: 32px;
          top: 50%;
          width: 32px;
          height: 19px;
          padding: 0;
          border: none;
          border-radius: 999px;
          /* Matches the settings-style switches in IntegrationsNotchCard. */
          background: rgba(120, 120, 128, 0.36);
          box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
          cursor: pointer;
          opacity: 0;
          visibility: hidden;
          pointer-events: none;
          transform: translate(3px, -50%) scale(0.98);
          transition: opacity 80ms ease, transform 80ms ease,
            background 140ms ease;
        }
        .agent-notch-voice-switch[aria-checked="true"] {
          background: #32d74b;
        }
        .agent-notch-voice-control[data-enabled="true"]:hover .agent-notch-voice-switch,
        .agent-notch-voice-control[data-enabled="true"][data-keyboard-focus="true"] .agent-notch-voice-switch {
          opacity: 1;
          visibility: visible;
          pointer-events: auto;
          transform: translate(0, -50%) scale(1);
        }
        .agent-notch-voice-switch-thumb {
          position: absolute;
          top: 1.5px;
          left: 1.5px;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #fff;
          color: #636366;
          box-shadow: 0 1px 2.5px rgba(0, 0, 0, 0.35),
            0 0 0 0.5px rgba(0, 0, 0, 0.04);
          pointer-events: none;
          transform: translateX(0);
          transition: transform 140ms ease, color 140ms ease;
        }
        .agent-notch-voice-switch[aria-checked="true"] .agent-notch-voice-switch-thumb {
          color: #248a3d;
          transform: translateX(13px);
        }
        .agent-notch-parked-response-indicator {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: flex-end;
          opacity: 0;
          transition: opacity 180ms ease;
          pointer-events: none;
        }
        .agent-notch-parked-response-indicator.is-active {
          opacity: 1;
        }
        .agent-notch-parked-response-badge {
          position: relative;
          width: 18px;
          height: 18px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .agent-notch-parked-response-badge.no-icon {
          width: 10px;
        }
        .agent-notch-parked-response-blue-dot {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          background: #3b82f6;
          box-shadow: 0 0 0 1px rgba(255,255,255,0.2),
            0 0 2px rgba(59,130,246,0.3);
        }
        .agent-notch-parked-response-badge.has-icon
          .agent-notch-parked-response-blue-dot {
          position: absolute;
          top: -1px;
          right: -2px;
        }
        .agent-notch-voice-control[data-keyboard-focus="true"] .agent-notch-voice-toggle-button:focus-visible,
        .agent-notch-voice-control[data-keyboard-focus="true"] .agent-notch-voice-switch:focus-visible {
          outline: none;
          box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.32);
        }
        .agent-notch-request-cancel-tooltip {
          position: absolute;
          top: 50%;
          padding: 4px 8px;
          border-radius: 999px;
          background: rgba(22, 24, 28, 0.92);
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28),
            inset 0 0 0 1px rgba(255, 255, 255, 0.1);
          color: rgba(255, 255, 255, 0.9);
          font-size: 11px;
          font-weight: 500;
          line-height: 1;
          letter-spacing: 0.01em;
          white-space: nowrap;
          pointer-events: none;
          opacity: 0;
          transition: opacity 80ms ease, transform 80ms ease;
        }
        .agent-notch-request-cancel-tooltip {
          right: calc(100% + 6px);
          transform: translate(-3px, -50%) scale(0.98);
        }
        .agent-notch-request-cancel:hover .agent-notch-request-cancel-tooltip,
        .agent-notch-request-cancel:focus-visible .agent-notch-request-cancel-tooltip {
          opacity: 1;
          transform: translate(0, -50%) scale(1);
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-voice-switch,
          .agent-notch-voice-switch-thumb,
          .agent-notch-request-cancel-tooltip {
            transition: none;
          }
        }
        /* "active" modifier — used for screen-capture-on AND for the
           composer-open toggle so the user can see at a glance which
           action is currently engaged and a second click will turn it
           off. Solid frosted-white fill (a bit more present than the
           plain hover state) so the toggled state is unambiguous
           without introducing an accent color that would compete with
           the rest of the notch. Brighter glyph for contrast. */
        .agent-notch-attach-button.is-active {
          background: rgba(255, 255, 255, 0.22);
          color: rgba(255, 255, 255, 1);
        }
        .agent-notch-attach-button.is-active:hover {
          background: rgba(255, 255, 255, 0.28);
        }

        /* Composer textarea enter/exit animations. Keyframes (not
           transitions) because the wrapper actually mounts/unmounts —
           transitions would skip the initial frame since there's no
           previous value to interpolate from. The 'both' fill-mode locks
           the start state before the animation starts and the end state
           after it finishes, so the wrapper holds its faded state
           between exit and the deferred React unmount. */
        @keyframes agent-notch-composer-enter {
          from {
            opacity: 0;
            transform: translateY(-4px) scale(0.985);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        .agent-notch-composer {
          box-sizing: border-box;
          transform-origin: top center;
          /* Enter on the SAME clock as the surface height growth
             (NOTCH_SIZE_TRANSITION_MS). A shorter duration here made the
             textarea finish scaling/fading in well before the notch bottom
             stopped dropping, so the expansion read as two separate
             downward movements instead of one. */
          animation: agent-notch-composer-enter ${transitionMs}ms
            ${easing} both;
          will-change: opacity, transform;
        }
        .agent-notch-composer.is-exiting {
          /* The shared silhouette clips the retained outgoing composer. A
             second opacity/scale animation here creates another ending. */
          animation: none;
        }
        /* Inline prompt editing temporarily displaces the permanent follow-up
           composer. Restoring it is a mode swap inside an already-open surface,
           not a new surface entrance, so replaying the grow/fade reads as an
           input box filling in underneath the result. */
        .agent-notch-composer.is-restoring {
          animation: none;
        }
        @media (prefers-reduced-motion: reduce) {
          .agent-notch-composer {
            animation: none;
            opacity: 1;
            transform: none;
          }
        }
        /* Squircle the input box and prompt pill corners (continuous curvature) to match
           the rest of the OS-native surfaces instead of a plain circular radius. */
        .agent-notch-composer-input,
        .agent-notch-prompt-pill {
          -electron-corner-smoothing: system-ui;
        }
        /* Match the side-notch search field: crisp typesetting without a
           text glow, which softens the glyph edges at this compact size. */
        .agent-notch-composer-input::placeholder {
          color: rgba(236, 239, 247, 0.62);
          font-weight: 450;
          letter-spacing: 0.2px;
        }
        .agent-notch-keycap {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-radius: 0.5rem;
          background: rgba(255, 255, 255, 0.12);
          border: 1px solid rgba(255, 255, 255, 0.02);
          padding: 2px 6px;
          font-family: inherit;
          font-size: 10px;
          font-weight: 600;
          line-height: 1.4;
          color: rgba(255, 255, 255, 0.7);
          -webkit-backdrop-filter: blur(8px);
          backdrop-filter: blur(8px);
          box-shadow: 0 1px rgba(255, 255, 255, 0.1), inset 0 4px 6px rgba(30, 30, 30, 0.15), 1px 2px 3px rgba(34, 34, 34, 0.3), 0 1px 4px rgba(53, 56, 87, 0.2);
          -webkit-user-select: none;
          user-select: none;
        }
        /* Scroll container for the agent response card — hides the
           scrollbar (matching the legacy bottom-screen panel) and
           re-enables text selection so users can copy answers. */
        .agent-notch-response-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
          -webkit-user-select: text;
          user-select: text;
          cursor: default;
        }
        .agent-notch-response-scroll::-webkit-scrollbar { display: none; }
        .agent-notch-answer-actions { display: flex; align-items: center; gap: 8px; }
        .agent-notch-answer-actions:empty { display: none; }
        .agent-notch-answer-actions button:disabled { opacity: 0.6; cursor: default; }
        .agent-notch-answer-actions button:focus-visible { outline: 2px solid #b5d0ff; outline-offset: 2px; }
        .agent-notch-answer-actions [role="alert"] { font-size: 12px; color: #ffd0cb; }
        .agent-notch-table-scroll {
          max-width: 100%;
          margin: 0.6em 0;
          padding-bottom: 4px;
          border-radius: 8px;
          overflow-x: auto;
          overflow-y: hidden;
          overscroll-behavior-x: contain;
          scrollbar-width: auto !important;
          scrollbar-color: auto;
        }
        .agent-notch-table-scroll::-webkit-scrollbar {
          display: block !important;
          height: 7px;
        }
        .agent-notch-table-scroll::-webkit-scrollbar-track {
          background: rgba(255,255,255,0.06);
          border-radius: 999px;
        }
        .agent-notch-table-scroll::-webkit-scrollbar-thumb {
          background: rgba(255,255,255,0.3);
          border-radius: 999px;
        }
        .agent-notch-table-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(255,255,255,0.5);
        }
        .agent-notch-table-scroll:focus-visible {
          outline: 2px solid #b5d0ff;
          outline-offset: 2px;
        }
        .agent-notch-table-scroll table {
          width: max-content;
          min-width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          line-height: 1.5;
        }
        .agent-notch-table-scroll th,
        .agent-notch-table-scroll td {
          min-width: 140px;
          max-width: 260px;
          white-space: normal !important;
          overflow-wrap: anywhere;
          vertical-align: top;
        }
        /* A response made entirely of a rich widget already sits in the
           expanded column's 12px row rhythm. Remove the prose-only vertical
           padding here so it does not stack with that gap and make cards look
           much farther from the prompt/composer than they are from the sides. */
        .agent-notch-response-scroll:has(> .ask-response-markdown > .agent-widget-rail:only-child) {
          padding-top: 0 !important;
          padding-bottom: 0 !important;
          /* Restore the height otherwise reserved for the prose padding above. */
          --coding-card-max-height: var(--agent-notch-widget-max-height) !important;
        }
        /* The rail, not each legacy card, owns spacing in markdown flow. This
           keeps every widget on one predictable rhythm while preserving the
           card's full-width geometry. First/last-child rules below collapse
           these margins when the widget is the whole notch response. */
        .agent-widget-rail {
          margin: 0.6em 0;
        }
        .agent-widget-rail > * {
          width: 100% !important;
          max-width: none !important;
          margin: 0 !important;
          box-sizing: border-box;
        }
        .agent-notch-response-prompt {
          position: relative;
          width: 100%;
          padding: 13px 16px;
          border: 0;
          border-bottom: 1px solid rgba(255,255,255,0.1);
          background: linear-gradient(180deg, rgba(255,255,255,0.07) 0%, rgba(255,255,255,0.025) 100%);
          box-sizing: border-box;
          font: inherit;
          text-align: left;
          -webkit-user-select: text;
          user-select: text;
          cursor: default;
        }
        .agent-notch-response-prompt-expandable {
          padding-right: 31px;
          cursor: pointer;
        }
        .agent-notch-response-prompt-text {
          display: block;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          word-break: break-word;
          font-size: 15px;
          line-height: 1.35;
          font-weight: 500;
          color: rgba(255,255,255,0.86);
        }
        .agent-notch-response-prompt-expanded .agent-notch-response-prompt-text {
          display: block;
          -webkit-line-clamp: unset;
          white-space: pre-wrap;
          text-overflow: clip;
          max-height: 110px;
          overflow-y: auto;
          overflow-x: hidden;
        }
        .agent-notch-response-prompt-toggle {
          position: absolute;
          top: 50%;
          right: 15px;
          width: 10px;
          height: 10px;
          padding: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          color: rgba(255,255,255,0.86);
          opacity: 0;
          transform: translateY(-50%);
          transition: opacity 140ms ease;
          cursor: pointer;
        }
        .agent-notch-response-prompt-expandable:hover .agent-notch-response-prompt-toggle,
        .agent-notch-response-prompt:focus-visible .agent-notch-response-prompt-toggle,
        .agent-notch-response-prompt-expanded .agent-notch-response-prompt-toggle {
          opacity: 1;
        }
        .agent-notch-response-prompt-expandable:hover .agent-notch-response-prompt-toggle,
        .agent-notch-response-prompt:focus-visible .agent-notch-response-prompt-toggle {
          color: rgba(255,255,255,0.96);
        }
        .agent-notch-response-prompt:focus-visible {
          outline: 1px solid rgba(255,255,255,0.22);
          outline-offset: -2px;
        }
        .agent-notch-response-prompt-chevron {
          width: 9px;
          height: 9px;
          border-right: 1.5px solid currentColor;
          border-bottom: 1.5px solid currentColor;
          transform: translateY(-1px) rotate(45deg);
          transition: transform 140ms ease;
        }
        .agent-notch-response-prompt-expanded .agent-notch-response-prompt-chevron {
          transform: translateY(1px) rotate(225deg);
        }
        /* Shared footer slot holding BOTH faces — the running tool tags and the
           settled Sources button — stacked in ONE grid cell so they sit in the
           same spot and cross-dissolve in place when one takes over from the
           other. The grid sizes to the taller face, so the slot height stays put
           across the swap and the answer above never shifts. */
        .agent-notch-footer-morph {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
        }
        /* While the agent is still working, the tag footer is usually the LAST
           row in the body (no answer/composer yet), so it would otherwise sit on
           the tight 8px bottom inset and read as crammed against the notch's
           rounded bottom edge. Give the working state real breathing room below.
           The Sources state doesn't need it — an answer sits above and the
           composer/inset sit below — so the extra space is scoped to is-tags. */
        .agent-notch-footer-morph.is-tags {
          margin-bottom: 8px;
        }
        .agent-notch-footer-morph > .agent-notch-footer-face {
          grid-area: 1 / 1;
          min-width: 0;
          /* Anchor any scale to the left edge so content holds its horizontal
             position as it dissolves (center-origin would drift it inward). */
          transform-origin: left center;
          transition:
            opacity 300ms cubic-bezier(0.32, 0.72, 0, 1),
            transform 300ms cubic-bezier(0.32, 0.72, 0, 1),
            filter 300ms cubic-bezier(0.32, 0.72, 0, 1);
        }
        .agent-notch-footer-face.is-active {
          opacity: 1;
          pointer-events: auto;
        }
        .agent-notch-footer-face.is-inactive {
          opacity: 0;
          pointer-events: none;
        }
        /* The outgoing tags get a hint of depth — a small shrink + blur — as they
           dissolve out. The Sources face fades with opacity ONLY: a transform or
           filter (or a will-change of either) on that face would make it the
           containing block for the Sources popover and break its drawer
           positioning, so those are scoped to the tags face alone. */
        .agent-notch-footer-face-sources {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 0 16px;
          /* Deliberately NOT promoted to its own layer (no will-change, no
             isolation). will-change: opacity here would make this face a
             backdrop root, so the Sources popover's backdrop-filter would
             sample only this face (the tiny trigger) instead of the answer
             content behind it — i.e. the frosted-glass blur would silently do
             nothing. Leaving it un-isolated lets the popover blur the real
             answer. (transform/filter must still never be set here — they'd
             also become the popover's containing block and break its drawer
             positioning.) */
          isolation: auto;
        }
        .agent-notch-footer-face-sources > .agent-notch-sources {
          padding: 0;
        }
        .agent-notch-footer-face-tags {
          will-change: opacity, transform, filter;
        }
        .agent-notch-footer-face-tags.is-active {
          transform: scale(1);
          filter: blur(0px);
        }
        .agent-notch-footer-face-tags.is-inactive {
          transform: scale(0.94);
          filter: blur(2.5px);
        }
        /* Sources footer: a single compact control showing the stacked
           favicons of everything the agent used, labeled "Sources". The
           detailed list opens as a popover ABOVE the control. */
        .agent-notch-sources {
          display: flex;
          /* Shares the running tags' 16px inset and leaves all vertical spacing
             to the body's 12px inter-row flex gap, so when this Sources control
             takes over the tool-tag slot it neither shifts sideways nor up/down —
             the tag settles straight into the button. (Must stay identical to
             .agent-notch-activity's inset or the morph jumps sideways.) */
          padding: 0 16px;
        }
        /* Keeps the completed tool tag's pill height and icon/label layout,
           with a brighter fill and text so the Sources and Open answer actions
           remain easy to find against the translucent notch. */
        .agent-notch-sources-trigger {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          height: 28px;
          padding: 4px 11px 4px 8px;
          border: 0;
          background: rgba(255, 255, 255, 0.1);
          color: rgba(255, 255, 255, 0.82);
          border-radius: 999px;
          box-sizing: border-box;
          cursor: pointer;
          /* Entrance/exit is owned by the footer face's cross-dissolve (see
             .agent-notch-footer-face); this only animates the hover state. */
          transition: background 160ms ease, color 160ms ease;
        }
        .agent-notch-sources-trigger:hover,
        .agent-notch-sources-trigger:focus-visible {
          background: rgba(255, 255, 255, 0.14);
          color: rgba(255, 255, 255, 0.95);
          outline: none;
        }
        .agent-notch-sources-trigger-icons {
          display: flex;
          align-items: center;
          gap: 3px;
        }
        .agent-notch-sources-favicon {
          display: block;
          flex-shrink: 0;
        }
        .agent-notch-sources-favicon-web {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background: rgba(255, 255, 255, 0.16);
          color: rgba(255, 255, 255, 0.85);
        }
        /* Wrapper for a real integration logo (Gmail, Slack, …). The logo sits,
           smaller, centered inside a larger glassmorphic disc (frosted
           translucent fill + blur) so the full icon shows uncropped against the
           dark notch. */
        .agent-notch-sources-favicon-app {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background: rgba(255, 255, 255, 0.12);
          backdrop-filter: blur(8px) saturate(1.3);
          -webkit-backdrop-filter: blur(8px) saturate(1.3);
          box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
        }
        .agent-notch-sources-favicon-app img,
        .agent-notch-sources-favicon-app svg {
          display: block;
          object-fit: contain;
        }
        /* Bare logo (no disc/background) for the expanded list rows. */
        .agent-notch-sources-favicon-bare {
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .agent-notch-sources-favicon-bare img,
        .agent-notch-sources-favicon-bare svg {
          display: block;
          object-fit: contain;
        }
        /* Real site favicon for a generic web source. Rendered bare — no
           backing tile or ring — so circular favicons stay circular instead of
           sitting on a visible square. DuckDuckGo's icons already carry their
           own shape/background, so they read cleanly on the dark drawer. */
        .agent-notch-sources-favicon-img {
          display: block;
          flex-shrink: 0;
          object-fit: contain;
        }
        /* Retains the tool tag's typography while inheriting the action's
           brighter foreground for both the resting and interactive states. */
        .agent-notch-sources-label {
          font-size: 11.5px;
          line-height: 1;
          font-weight: 560;
          letter-spacing: -0.01em;
          color: inherit;
        }
        /* Anchored to the right edge of the card and spanning the full height
           of the response body, so it reads as a side drawer that slides out
           from the right of the Sources control rather than a small popover
           above it. The card's overflow:hidden clips the drawer to the card's
           rounded corners. */
        .agent-notch-sources-popover {
          position: absolute;
          top: calc(50% + 22px);
          right: 3%;
          left: auto;
          transform: translateY(-50%);
          width: 68%;
          min-width: 230px;
          height: auto;
          max-height: min(282px, calc(100% - 64px));
          overflow-y: auto;
          overflow-x: hidden;
          padding: 5px;
          /* Apple dark "menu material": a near-opaque dark panel. The backdrop
             blur stays for a hint of glassy life at the edges, but the fill is
             intentionally high (~0.97) so the answer behind never reads through
             — Chromium's backdrop-filter doesn't reliably wash out the content
             in this nesting, so opacity (not blur) is what guarantees the rows
             stay clean and legible. The dark neutral tint keeps it in the
             notch's color family. */
          background: linear-gradient(180deg, rgba(32,32,35,0.965) 0%, rgba(19,19,22,0.98) 100%);
          /* Faint light hairline rim, the way macOS vibrancy materials are
             edged; the bright top edge comes from the inset highlight below. */
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 22px;
          /* Continuous (squircle) corners to match the notch card and the rest
             of the UI, so the drawer's corners read as the same family as its
             parent card rather than a tighter circular arc. */
          -electron-corner-smoothing: system-ui;
          box-shadow:
            0 14px 44px rgba(0,0,0,0.5),
            0 2px 10px rgba(0,0,0,0.34),
            inset 0 0.5px 0 rgba(255,255,255,0.14);
          backdrop-filter: blur(42px) saturate(1.7);
          -webkit-backdrop-filter: blur(42px) saturate(1.7);
          -webkit-font-smoothing: antialiased;
          z-index: 6;
          -ms-overflow-style: none;
          scrollbar-width: none;
          /* Grows out from the card's right edge, where it's anchored. */
          transform-origin: 100% 50%;
          animation: agent-notch-sources-drawer-in 220ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        @keyframes agent-notch-sources-drawer-in {
          from { opacity: 0; transform: translate(10px, -50%) scale(0.965); }
          to { opacity: 1; transform: translate(0, -50%) scale(1); }
        }
        .agent-notch-sources-popover::-webkit-scrollbar { display: none; }
        .agent-notch-sources-item {
          display: flex;
          flex-direction: column;
          align-items: stretch;
          gap: 3px;
          width: 100%;
          text-align: left;
          padding: 7px 11px;
          border: 0;
          background: transparent;
          /* Concentric with the popover: outer 22px radius − 5px popover
             padding ≈ 17px keeps the row corners parallel to the drawer edge. */
          border-radius: 17px;
          -electron-corner-smoothing: system-ui;
          cursor: pointer;
          /* Apple menu rows snap their highlight in fast and fade it out. */
          transition: background 120ms ease;
        }
        .agent-notch-sources-item:hover,
        .agent-notch-sources-item:focus-visible {
          background: rgba(255, 255, 255, 0.09);
          outline: none;
        }
        .agent-notch-sources-item:active {
          background: rgba(255, 255, 255, 0.13);
        }
        /* Top row: bare integration logo + the sender, read as the source's
           identity. The subject sits on its own line below. */
        .agent-notch-sources-item-header {
          display: flex;
          align-items: center;
          gap: 9px;
          min-width: 0;
        }
        .agent-notch-sources-item-favicon {
          flex-shrink: 0;
        }
        .agent-notch-sources-item-sender {
          min-width: 0;
          font-size: 13px;
          line-height: 1.3;
          /* Medium, not heavy — macOS menu rows read in SF Text medium, so the
             old 600 looked chunky next to the system's own menus. */
          font-weight: 500;
          letter-spacing: -0.012em;
          color: rgba(255, 255, 255, 0.92);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .agent-notch-sources-item-subject {
          font-size: 12px;
          line-height: 1.3;
          font-weight: 400;
          letter-spacing: -0.006em;
          color: rgba(255, 255, 255, 0.5);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        /* Collapse the trailing margin on the markdown's last block so
           the bottom of the card matches its top visually. The shared
           markdown <p> component renders with margin-bottom: 0.75em
           which otherwise stacks on top of the scroll container's
           padding-bottom and makes the response card look bottom-heavy.
           Same rule is applied inside AgentResponseStyles for the pill
           — we just need a local copy because that style block is not
           mounted inside the notch. */
        /* !important is required: the draft card (DraftBlock) sets margin via
           an INLINE style (margin: 1.2em 0), and the shared <p> renderer sets
           margin inline too. A plain rule loses to inline styles, so without
           !important the top margin survives while the bottom is zeroed —
           that mismatch is what makes the card look top-heavy. */
        .agent-notch-response-scroll .ask-response-markdown > *:first-child {
          margin-top: 0 !important;
        }
        .agent-notch-response-scroll .ask-response-markdown > *:last-child {
          margin-bottom: 0 !important;
        }
        /* Soft fades at the scroll edges so text visibly trails off into the
           surface instead of being hard-cut. Which edges fade is driven
           dynamically by scroll position (see ResponseScroll): the BOTTOM
           fades while there's more answer below, and the TOP fades once the
           user has scrolled and there's answer hidden above. At the very top
           the first line stays crisp; at the very bottom the last line does.
           The 22px ramp matches the maskImage the old preview card used. */
        .agent-notch-response-scroll-fade-bottom {
          -webkit-mask-image: linear-gradient(to bottom, black 0%, black calc(100% - 22px), transparent 100%);
          mask-image: linear-gradient(to bottom, black 0%, black calc(100% - 22px), transparent 100%);
        }
        .agent-notch-response-scroll-fade-top {
          -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 22px, black 100%);
          mask-image: linear-gradient(to bottom, transparent 0%, black 22px, black 100%);
        }
        .agent-notch-response-scroll-fade-both {
          -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 22px, black calc(100% - 22px), transparent 100%);
          mask-image: linear-gradient(to bottom, transparent 0%, black 22px, black calc(100% - 22px), transparent 100%);
        }
        /* The fade above is for prose. Applied to a structured widget it
           attenuates the ENTIRE card — including an intentionally opaque
           background — and lets desktop content show through its lower edge.
           Rich widgets own their own overflow/fades, so keep their material
           fully opaque even when the shared response scroller overflows. */
        .agent-notch-response-scroll:has(> .ask-response-markdown > .agent-widget-rail:only-child) {
          -webkit-mask-image: none !important;
          mask-image: none !important;
        }
        /* Collapsed top-prompt: a long submitted prompt is clamped to two lines
           plus a peeking sliver of the next line (height set inline). A deep
           34px bottom ramp dissolves that peek line (and the tail of line two)
           into the surface so the cut clearly reads as "there's more — click to
           expand". Deeper than the answer's 22px fade on purpose: the prompt has
           no scrollbar or motion cue, so the fade alone has to sell "keep going".
           Keep this in sync with TRANSCRIPT_COLLAPSED_PEEK_PX in AgentNotch. */
        .agent-notch-transcript-collapsed {
          -webkit-mask-image: linear-gradient(to bottom, black 0%, black calc(100% - 34px), transparent 100%);
          mask-image: linear-gradient(to bottom, black 0%, black calc(100% - 34px), transparent 100%);
        }

        /* ============== Create Prompt Liquid Glass widget =================
           No redundant title band: the screenshots and beautifully rendered
           Markdown are the entire hierarchy. The outer glass catches light;
           the inner reading plane stays calm enough for dense prompt text. */
        .agent-notch-prompt-widget-shell {
          display: flex;
          flex-direction: column;
          gap: 7px;
          margin-top: 2px;
          margin-bottom: -6px;
          padding: 0 8px 8px;
          box-sizing: border-box;
        }
        .agent-notch-prompt-widget-error {
          padding: 0 4px;
          color: #ff8b80;
          font-size: 12px;
          font-weight: 520;
          line-height: 19px;
        }
        .agent-notch-prompt-widget {
          position: relative;
          isolation: isolate;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 8px;
          box-sizing: border-box;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 20px;
          background:
            radial-gradient(125% 105% at -5% -12%, rgba(255, 255, 255, 0.2) 0%, rgba(255, 255, 255, 0.04) 48%, transparent 70%),
            radial-gradient(95% 120% at 108% 115%, rgba(92, 142, 255, 0.16) 0%, transparent 64%),
            linear-gradient(145deg, rgba(29, 31, 38, 0.9) 0%, rgba(16, 18, 24, 0.94) 100%);
          -webkit-backdrop-filter: blur(28px) saturate(155%);
          backdrop-filter: blur(28px) saturate(155%);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.22),
            inset 0 -1px 0 rgba(255, 255, 255, 0.045),
            0 18px 48px rgba(0, 0, 0, 0.28),
            0 2px 8px rgba(0, 0, 0, 0.16);
        }
        .agent-notch-prompt-widget::before {
          content: "";
          position: absolute;
          z-index: 0;
          inset: 0;
          border-radius: inherit;
          pointer-events: none;
          background: linear-gradient(118deg, rgba(255, 255, 255, 0.12), transparent 30%, transparent 72%, rgba(163, 193, 255, 0.06));
          -webkit-mask-image: linear-gradient(to bottom, black, transparent 58%);
          mask-image: linear-gradient(to bottom, black, transparent 58%);
        }
        .agent-notch-prompt-widget::after {
          content: "";
          position: absolute;
          z-index: 0;
          width: 150px;
          height: 90px;
          right: -54px;
          bottom: -52px;
          border-radius: 999px;
          pointer-events: none;
          background: rgba(107, 154, 255, 0.12);
          filter: blur(28px);
        }
        .agent-notch-prompt-gallery {
          position: relative;
          z-index: 1;
          display: grid;
          gap: 8px;
          min-width: 0;
        }
        .agent-notch-prompt-gallery--solo {
          grid-template-columns: minmax(0, 1fr);
        }
        .agent-notch-prompt-gallery--pair {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .agent-notch-prompt-gallery--strip {
          grid-auto-flow: column;
          grid-auto-columns: minmax(132px, 44%);
          overflow-x: auto;
          overflow-y: hidden;
          overscroll-behavior-inline: contain;
          scroll-snap-type: inline proximity;
        }
        .agent-notch-prompt-gallery::-webkit-scrollbar {
          width: 0;
          height: 0;
        }
        .agent-notch-prompt-shot {
          position: relative;
          height: var(--agent-notch-prompt-shot-height, 86px);
          min-width: 0;
          overflow: hidden;
          border: 1px solid rgba(255, 255, 255, 0.13);
          border-radius: 14px;
          background: rgba(3, 5, 10, 0.4);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.12),
            0 9px 24px rgba(0, 0, 0, 0.24);
          scroll-snap-align: start;
          transition:
            border-color 180ms ease,
            box-shadow 180ms ease;
        }
        .agent-notch-prompt-shot:hover {
          border-color: rgba(255, 255, 255, 0.24);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.17),
            0 10px 28px rgba(0, 0, 0, 0.3),
            0 0 24px rgba(103, 151, 255, 0.09);
        }
        .agent-notch-prompt-shot::after {
          content: "";
          position: absolute;
          z-index: 3;
          inset: 0;
          border-radius: inherit;
          pointer-events: none;
          background: linear-gradient(180deg, rgba(255, 255, 255, 0.08), transparent 28%, transparent 72%, rgba(0, 0, 0, 0.12));
          box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.035);
        }
        .agent-notch-prompt-shot-backdrop,
        .agent-notch-prompt-shot-image {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          display: block;
          user-select: none;
        }
        .agent-notch-prompt-shot-backdrop {
          z-index: 0;
          object-fit: cover;
          opacity: 0.48;
          filter: blur(18px) saturate(130%) brightness(0.74);
          transform: scale(1.18);
        }
        .agent-notch-prompt-shot-image {
          z-index: 2;
          object-fit: contain;
          filter: saturate(1.03) contrast(1.01);
        }
        .agent-notch-prompt-content {
          position: relative;
          z-index: 1;
          min-height: 82px;
          overflow-x: hidden;
          overflow-y: auto;
          padding: 11px 13px 49px;
          box-sizing: border-box;
          border: 1px solid rgba(255, 255, 255, 0.085);
          border-radius: 14px;
          background:
            radial-gradient(120% 90% at 0% 0%, rgba(255, 255, 255, 0.055), transparent 62%),
            rgba(2, 4, 9, 0.2);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.055),
            inset 0 -18px 30px rgba(0, 0, 0, 0.055);
          overscroll-behavior: contain;
          cursor: text;
          transition:
            border-color 160ms ease,
            background-color 160ms ease,
            box-shadow 160ms ease;
        }
        .agent-notch-prompt-content:hover {
          border-color: rgba(255, 255, 255, 0.13);
        }
        .agent-notch-prompt-content--editing {
          padding: 0;
          overflow: hidden;
          border-color: rgba(169, 199, 255, 0.18);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.08),
            0 0 0 1px rgba(97, 147, 255, 0.045),
            0 0 24px rgba(63, 122, 255, 0.05);
        }
        .agent-notch-prompt-markdown {
          color: rgba(248, 250, 255, 0.92);
          font-size: 13.5px;
          font-weight: 410;
          line-height: 1.55;
          letter-spacing: -0.006em;
          overflow-wrap: anywhere;
          text-shadow: 0 1px 10px rgba(0, 0, 0, 0.12);
        }
        .agent-notch-prompt-markdown > :first-child {
          margin-top: 0;
        }
        .agent-notch-prompt-markdown > :last-child {
          margin-bottom: 0;
        }
        .agent-notch-prompt-markdown p {
          margin: 0 0 9px;
        }
        .agent-notch-prompt-markdown h1,
        .agent-notch-prompt-markdown h2,
        .agent-notch-prompt-markdown h3 {
          margin: 15px 0 7px;
          color: rgba(255, 255, 255, 0.98);
          font-weight: 670;
          line-height: 1.24;
          letter-spacing: -0.025em;
        }
        .agent-notch-prompt-markdown h1 {
          font-size: 18px;
        }
        .agent-notch-prompt-markdown h2 {
          font-size: 16px;
        }
        .agent-notch-prompt-markdown h3 {
          font-size: 14px;
          letter-spacing: -0.012em;
        }
        .agent-notch-prompt-markdown strong {
          color: #fff;
          font-weight: 670;
        }
        .agent-notch-prompt-markdown em {
          color: rgba(220, 231, 255, 0.94);
        }
        .agent-notch-prompt-markdown ul,
        .agent-notch-prompt-markdown ol {
          margin: 7px 0 10px;
          padding-left: 20px;
        }
        .agent-notch-prompt-markdown li {
          margin: 3px 0;
          padding-left: 2px;
        }
        .agent-notch-prompt-markdown li::marker {
          color: rgba(143, 181, 255, 0.92);
          font-weight: 650;
        }
        .agent-notch-prompt-markdown blockquote {
          margin: 10px 0;
          padding: 7px 10px;
          border-left: 2px solid rgba(132, 174, 255, 0.75);
          border-radius: 0 8px 8px 0;
          color: rgba(224, 233, 251, 0.88);
          background: rgba(117, 158, 240, 0.07);
        }
        .agent-notch-prompt-markdown blockquote p {
          margin: 0;
        }
        .agent-notch-prompt-markdown code {
          padding: 0.14em 0.38em;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 5px;
          color: rgba(215, 229, 255, 0.98);
          background: rgba(116, 154, 229, 0.11);
          font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
          font-size: 0.88em;
        }
        .agent-notch-prompt-markdown pre {
          max-width: 100%;
          margin: 10px 0;
          padding: 10px 11px;
          overflow-x: auto;
          border: 1px solid rgba(255, 255, 255, 0.085);
          border-radius: 10px;
          background: rgba(0, 0, 0, 0.24);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.035);
        }
        .agent-notch-prompt-markdown pre code {
          padding: 0;
          border: 0;
          background: transparent;
          white-space: pre;
        }
        .agent-notch-prompt-markdown a {
          color: rgba(143, 184, 255, 0.98);
          text-decoration: none;
          border-bottom: 1px solid rgba(143, 184, 255, 0.34);
        }
        .agent-notch-prompt-markdown hr {
          height: 1px;
          margin: 12px 0;
          border: 0;
          background: linear-gradient(90deg, rgba(255,255,255,0.16), transparent);
        }
        .agent-notch-prompt-markdown table {
          display: block;
          max-width: 100%;
          margin: 10px 0;
          overflow-x: auto;
          border-spacing: 0;
          border-collapse: separate;
          font-size: 12px;
        }
        .agent-notch-prompt-markdown th,
        .agent-notch-prompt-markdown td {
          padding: 5px 8px;
          border-right: 1px solid rgba(255, 255, 255, 0.075);
          border-bottom: 1px solid rgba(255, 255, 255, 0.075);
          text-align: left;
        }
        .agent-notch-prompt-markdown th {
          color: #fff;
          background: rgba(255, 255, 255, 0.07);
        }
        .agent-notch-prompt-markdown input[type="checkbox"] {
          margin: 0 5px 0 0;
          accent-color: #8ab5ff;
        }
        .agent-notch-prompt-image-ref {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          min-width: 0;
          margin: 0 1px;
          padding: 1px 5px 1px 4px;
          border: 1px solid rgba(154, 190, 255, 0.2);
          border-radius: 999px;
          color: rgba(210, 226, 255, 0.96);
          background: rgb(35, 51, 80);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
          font-size: 0.82em;
          font-weight: 650;
          line-height: 1.45;
          vertical-align: 0.08em;
          white-space: nowrap;
        }
        .agent-notch-prompt-shot-badge {
          position: absolute;
          z-index: 4;
          top: 7px;
          left: 7px;
          margin: 0;
          padding: 2px 6px 2px 5px;
          -webkit-backdrop-filter: blur(12px) saturate(145%);
          backdrop-filter: blur(12px) saturate(145%);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.12),
            0 3px 10px rgba(0, 0, 0, 0.32);
          pointer-events: none;
        }
        .agent-notch-prompt-textarea {
          display: block;
          width: 100%;
          max-height: inherit;
          margin: 0;
          padding: 12px 13px 50px;
          box-sizing: border-box;
          overflow: auto;
          resize: none;
          border: 0;
          outline: none;
          color: rgba(248, 250, 255, 0.94);
          background: transparent;
          caret-color: #a9c8ff;
          font: 410 13.5px/1.55 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
          letter-spacing: -0.006em;
        }
        .agent-notch-prompt-textarea::selection {
          background: rgba(104, 153, 255, 0.32);
        }
        .agent-notch-prompt-widget > .agent-notch-copy-btn {
          right: 14px;
          bottom: 14px;
        }

        /* ============== Draft Reply staged card =========================== */
        .agent-notch-draft-card {
          position: relative;
          display: flex;
          flex-direction: column;
          border-radius: 14px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          background: rgba(255, 255, 255, 0.05);
          transition: border-color 200ms ease;
        }
        .agent-notch-draft-card:focus-within {
          border-color: rgba(255, 255, 255, 0.18);
        }
        .agent-notch-draft-title {
          padding: 10px 14px 7px;
          font-size: 13px;
          font-weight: 600;
          line-height: 18px;
          color: rgba(255, 255, 255, 0.92);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          user-select: none;
          cursor: default;
          flex: none;
        }
        .agent-notch-draft-title-rule {
          height: 1px;
          flex: none;
          background: linear-gradient(
            90deg,
            transparent 0%,
            rgba(255, 255, 255, 0.11) 14%,
            rgba(255, 255, 255, 0.11) 86%,
            transparent 100%
          );
        }
        /* The Draft Reply textarea sits INSIDE .agent-notch-draft-card, so
           the card owns the wash/hairline/radius and the field itself is
           bare — otherwise the reply box would draw a second box inside the
           card's. */
        .agent-notch-draft-input {
          width: 100%;
          box-sizing: border-box;
          display: block;
          margin: 0;
          border: 0;
          background: transparent;
          outline: none;
          resize: none;
          overflow-y: auto;
          font-family: inherit;
          font-size: 15px;
          line-height: 22px;
          color: rgba(255, 255, 255, 0.96);
          /* Extra bottom padding so the last line clears the floating button. */
          padding: 12px 14px 46px 14px;
          /* Caret reveal must stop clear of the floating Copy button. */
          scroll-padding-bottom: 52px;
        }
        .agent-notch-draft-input::-webkit-scrollbar {
          width: 0;
          height: 0;
        }
      `
}
