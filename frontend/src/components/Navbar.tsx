"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

const NAV_LINKS = [
  { label: "Apps", href: "#productivity-graph" },
  { label: "Agent", href: "#voice-to-action" },
  { label: "Dictation", href: "#dictation" },
  { label: "Private", href: "#private" },
];

const GITHUB_REPO_URL = "https://github.com/faizjamadar18/VoiceDesk";
const DOWNLOAD_URL =
  "https://github.com/faizjamadar18/VoiceDesk/releases";

const GitHubMark = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path
      fill="currentColor"
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"
    />
  </svg>
);

const WindowsMark = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor">
    <path d="M3 5.45v6.38l7.5.07V5.45zm0 13.1l7.5 1.05v-6.45L3 13.1zm8.4 1.18L21 21V12.55H11.4zm0-15.48v6.38H21V3z" />
  </svg>
);

/**
 * Hydrilla-style collapsing glass navigation.
 *
 * The bar stays wide at the top of the page, then contracts into a rounded
 * pill after 50px of scroll. Nav links and the secondary action collapse to
 * zero width over 500ms so the remaining logo + CTA travel inward together.
 */
export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [holdWidth, setHoldWidth] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let frame = 0;

    const apply = () => setScrolled(window.scrollY > 50);
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        apply();
      });
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    window.addEventListener("load", apply);
    apply();

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("load", apply);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  // Keep the expanded width for one collapse-duration after scrolling back up,
  // so the links have room to fade in instead of being squeezed immediately.
  useEffect(() => {
    if (scrolled) {
      const timer = window.setTimeout(() => setHoldWidth(true), 0);
      return () => window.clearTimeout(timer);
    }

    const timer = window.setTimeout(
      () => setHoldWidth(false),
      reduceMotion ? 0 : 520
    );
    return () => window.clearTimeout(timer);
  }, [scrolled, reduceMotion]);

  useEffect(() => {
    if (scrolled || holdWidth) return;
    const element = frameRef.current;
    if (!element) return;

    const measure = () => setMeasuredWidth(element.getBoundingClientRect().width);
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrolled, holdWidth]);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => {
      if (query.matches) setMobileOpen(false);
    };
    query.addEventListener("change", closeOnDesktop);
    return () => query.removeEventListener("change", closeOnDesktop);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    const onPointerDown = (event: MouseEvent) => {
      if (!frameRef.current?.contains(event.target as Node)) {
        setMobileOpen(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  const expandedHoldStyle =
    !scrolled && holdWidth && measuredWidth > 0
      ? { minWidth: `min(${Math.round(measuredWidth)}px, 100%)` }
      : undefined;

  // On the landing page, the logo acts as a smooth "back to hero" control
  // instead of a normal route navigation that would do nothing.
  const handleBrandClick = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (window.location.pathname !== "/") return;
    event.preventDefault();
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  };

  return (
    <header className="vd-nav" data-scrolled={scrolled} data-site-navbar="true">
      <div className="vd-nav__frame" ref={frameRef} style={expandedHoldStyle}>
        <div className="vd-nav__bar">
          <div className="vd-nav__row">
            <Link
              className="vd-nav__brand"
              href="/"
              aria-label="VoiceDesk"
              onClick={handleBrandClick}
            >
              <span className="vd-nav__brand-inner">
                {/* Official mark taken from the footer lockup. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className="vd-nav__mark"
                  src="/voicedesk-footer-mark.svg"
                  width="167"
                  height="120"
                  alt=""
                  aria-hidden="true"
                />
              </span>
            </Link>

            <nav
              className="vd-nav__links"
              aria-hidden={scrolled}
              aria-label="Primary"
            >
              <div className="vd-nav__links-inner">
                {NAV_LINKS.map((link) => (
                  <a
                    key={link.label}
                    className="vd-nav__link"
                    href={link.href}
                    tabIndex={scrolled ? -1 : 0}
                  >
                    {link.label}
                  </a>
                ))}
              </div>
            </nav>

            <div className="vd-nav__actions">
              <a
                className="vd-nav__btn vd-nav__btn--github"
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Star VoiceDesk on GitHub"
              >
                <GitHubMark />
                <span>Star</span>
              </a>

              <a
                className="vd-nav__btn vd-nav__btn--download"
                href={DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Download VoiceDesk"
              >
                <WindowsMark />
                <span>Download</span>
              </a>

              <button
                type="button"
                className="vd-nav__menu-btn"
                aria-label={mobileOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileOpen}
                aria-controls="vd-mobile-menu"
                onClick={() => setMobileOpen((open) => !open)}
              >
                <span className="vd-nav__hamburger" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
              </button>
            </div>
          </div>
        </div>

        <div
          id="vd-mobile-menu"
          className="vd-nav__mobile"
          data-open={mobileOpen}
          aria-hidden={!mobileOpen}
        >
          <nav className="vd-nav__mobile-links" aria-label="Mobile">
            {NAV_LINKS.map((link) => (
              <a
                key={link.label}
                className="vd-nav__mobile-link"
                href={link.href}
                tabIndex={mobileOpen ? 0 : -1}
                onClick={() => setMobileOpen(false)}
              >
                {link.label}
              </a>
            ))}
            <a
              className="vd-nav__mobile-cta vd-nav__mobile-cta--github"
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Star VoiceDesk on GitHub"
              tabIndex={mobileOpen ? 0 : -1}
            >
              <GitHubMark />
              <span>Star</span>
            </a>
            <a
              className="vd-nav__mobile-cta vd-nav__mobile-cta--download"
              href={DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Download VoiceDesk"
              tabIndex={mobileOpen ? 0 : -1}
            >
              <WindowsMark />
              <span>Download</span>
            </a>
          </nav>
        </div>
      </div>
    </header>
  );
}
