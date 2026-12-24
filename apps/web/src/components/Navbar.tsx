import Link from "next/link";

const GITHUB_REPO_URL = "https://github.com/faizjamadar18/VoiceDesk";
const DOWNLOAD_URL =
  "https://github.com/faizjamadar18/VoiceDesk/releases/download/v0.1.2/VoiceDesk-Setup.exe";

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

const WindowsIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M3 5.45v6.38l7.5.07V5.45zm0 13.1l7.5 1.05v-6.45L3 13.1zm8.4 1.18L21 21V12.55H11.4zm0-15.48v6.38H21V3z" />
  </svg>
);

/**
 * Static top-of-hero navigation bar that scrolls naturally out of view.
 */
export default function Navbar() {
  return (
    <nav data-site-navbar="true" className="vd-nav-top">
      <div className="vd-nav-top__container">
        <div className="vd-nav-top__inner">
          <Link href="/" aria-label="VoiceDesk" className="vd-nav__brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="vd-nav__mark"
              src="/voicedesk-lockup-black.svg"
              width={594}
              height={120}
              alt=""
              aria-hidden="true"
            />
          </Link>

          <div className="vd-nav__controls">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Star VoiceDesk on GitHub"
              className="vd-nav__github"
            >
              <GitHubMark />
              <span className="vd-nav__github-label">Star</span>
            </a>

            <a href={DOWNLOAD_URL} className="vd-nav__cta">
              <span className="vd-nav__cta-icon" aria-hidden="true">
                <WindowsIcon />
              </span>
              <span>Download</span>
            </a>
          </div>
        </div>
      </div>
    </nav>
  );
}
