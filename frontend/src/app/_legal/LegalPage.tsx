import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import Navbar from "@/components/Navbar";

const titles = { privacy: "Privacy Policy", terms: "Terms of Service" };
type DocumentName = keyof typeof titles;

export function legalMetadata(page: DocumentName, description: string): Metadata {
  const title = `${titles[page]} | VoiceDesk.Studio`;
  const url = `https://voicedesk.studio/${page}`;
  return {
    metadataBase: new URL("https://voicedesk.studio"),
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: "VoiceDesk.Studio" },
    twitter: { card: "summary", title, description },
  };
}

export default function LegalPage({
  page,
  intro,
  children,
}: {
  page: DocumentName;
  intro: string;
  children: ReactNode;
}) {
  const other = page === "privacy" ? "terms" : "privacy";
  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-[760px] px-6 pt-28 pb-12 sm:pt-36 sm:pb-20">
        <article>
          <header className="l-head">
            <h1 className="t-d2">{titles[page]}</h1>
            <p className="t-subtitle l-head__sub">{intro}</p>
            <p className="mt-5 font-dm-mono text-[13px] text-[#636368]">
              Last updated <time dateTime="2026-12-23">December 23, 2026</time>
            </p>
          </header>
          <div className="space-y-4 text-base leading-relaxed text-[#454549] sm:text-[17px] [&_h2]:mt-9 [&_h2]:mb-3 [&_h2]:text-[22px] [&_h2]:leading-tight [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-[#1d1d1f] [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:text-black">
            {children}
            <h2>Contact</h2>
            <p>
              Faiz Jamadar operates VoiceDesk.Studio. For questions or requests,
              email{" "}
              <a href="mailto:faizjamadar18@gmail.com">faizjamadar18@gmail.com</a>.
            </p>
          </div>
        </article>
        <footer className="mt-12 flex flex-wrap justify-between gap-4 border-t border-black/10 pt-6 text-sm text-[#636368]">
          <Link className="hover:text-black" href="/">VoiceDesk.Studio</Link>
          <Link className="hover:text-black" href={`/${other}`}>{titles[other]}</Link>
        </footer>
      </main>
    </>
  );
}
