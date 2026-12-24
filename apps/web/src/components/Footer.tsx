"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import HalftoneWordmark from "./HalftoneWordmark";

const emptySubscribe = () => () => {};
const getClientYear = () => new Date().getFullYear();
const getServerYear = () => 2026;

const SOCIAL_LINKS = [
  {
    label: "X (Twitter)",
    href: "https://x.com/faizjamadar18",
    external: true,
    iconPath:
      "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z",
  },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/in/faizjamadar/",
    external: true,
    iconPath:
      "M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z",
  },
  {
    label: "GitHub",
    href: "https://github.com/faizjamadar18/VoiceDesk",
    external: true,
    iconPath:
      "M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2z",
    fillRule: "evenodd" as const,
  },
  {
    label: "Email",
    href: "mailto:faizjamadar18@gmail.com",
    external: false,
    iconPath:
      "M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4-8 5-8-5V6l8 5 8-5v2z",
  },
] as const;

const META_TEXT_CLASS =
  "font-[family-name:var(--font-dm-mono)] text-[13px] sm:text-sm leading-5 tracking-[-0.011em]";

/**
 * Borderless VoiceDesk footer pairing a clean utility bar with the interactive halftone lockup.
 */
export default function Footer() {
  const year = useSyncExternalStore(emptySubscribe, getClientYear, getServerYear);

  return (
    <footer className="w-full bg-white pt-4 md:pt-8 pb-[env(safe-area-inset-bottom,0px)] overflow-x-clip">
      <div className="max-w-[1248px] mx-auto px-6 flex flex-wrap items-center justify-between gap-x-8 gap-y-5 py-6">
        <div className="flex items-center gap-5 text-[#0f0f0f]/50">
          {SOCIAL_LINKS.map((item) => (
            <a
              key={item.label}
              href={item.href}
              target={item.external ? "_blank" : undefined}
              rel={item.external ? "noopener noreferrer" : undefined}
              className="transition-colors duration-150 hover:text-[#0f0f0f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0f0f0f]/25 rounded-sm"
            >
              <span className="sr-only">{item.label}</span>
              <svg aria-hidden="true" className="size-5" fill="currentColor" viewBox="0 0 24 24">
                <path
                  d={item.iconPath}
                  fillRule={"fillRule" in item ? item.fillRule : undefined}
                  clipRule={"fillRule" in item ? item.fillRule : undefined}
                />
              </svg>
            </a>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Link href="/privacy" className={`${META_TEXT_CLASS} text-[#0f0f0f]/65 hover:text-[#0f0f0f]`}>
            Privacy Policy
          </Link>
          <Link href="/terms" className={`${META_TEXT_CLASS} text-[#0f0f0f]/65 hover:text-[#0f0f0f]`}>
            Terms of Service
          </Link>
          <span className={`${META_TEXT_CLASS} text-[#0f0f0f]/40`}>
            © VoiceDesk {year}
          </span>
        </div>
      </div>

      <HalftoneWordmark />
    </footer>
  );
}
