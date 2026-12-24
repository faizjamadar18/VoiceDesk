"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const DEEP_LINK_BASE = "voicedesk://auth/callback";
const AUTO_REDIRECT_DELAY_MS = 300;
const OAUTH_PARAM_KEYS = [
  "access_token",
  "refresh_token",
  "code",
  "error",
  "error_description",
] as const;

type CallbackState =
  | { status: "loading"; targetUrl: null }
  | { status: "ready"; targetUrl: string }
  | {
      status: "error";
      targetUrl: string;
      errorCode: string | null;
      errorDescription: string | null;
    }
  | { status: "empty"; targetUrl: null };

function buildDeepLink(rawHash: string, rawSearch: string): string {
  const hash = rawHash.startsWith("#") && rawHash.length > 1 ? rawHash : "";
  const search =
    rawSearch.startsWith("?") && rawSearch.length > 1 ? rawSearch : "";
  return (
    DEEP_LINK_BASE +
    hash +
    (search ? (hash ? "&" : "?") + search.slice(1) : "")
  );
}

function parseCallbackState(rawHash: string, rawSearch: string): CallbackState {
  const hash = rawHash.startsWith("#") && rawHash.length > 1 ? rawHash : "";
  const search =
    rawSearch.startsWith("?") && rawSearch.length > 1 ? rawSearch : "";
  const hashParams = new URLSearchParams(hash.slice(1));
  const searchParams = new URLSearchParams(search.slice(1));

  const hasAuthParams = OAUTH_PARAM_KEYS.some((key) =>
    Boolean(hashParams.get(key)?.trim() || searchParams.get(key)?.trim()),
  );
  if (!hasAuthParams) {
    return { status: "empty", targetUrl: null };
  }

  const targetUrl = buildDeepLink(hash, search);
  const errorCode =
    hashParams.get("error")?.trim() || searchParams.get("error")?.trim() || null;
  const errorDescription =
    hashParams.get("error_description")?.trim() ||
    searchParams.get("error_description")?.trim() ||
    null;

  if (errorCode || errorDescription) {
    return {
      status: "error",
      targetUrl,
      errorCode,
      errorDescription,
    };
  }

  return { status: "ready", targetUrl };
}

function WindowsIcon() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 5.45v6.38l7.5.07V5.45zm0 13.1l7.5 1.05v-6.45L3 13.1zm8.4 1.18L21 21V12.55H11.4zm0-15.48v6.38H21V3z" />
    </svg>
  );
}

export default function CallbackClient() {
  const [state, setState] = useState<CallbackState>({
    status: "loading",
    targetUrl: null,
  });
  const processedRef = useRef(false);
  const hasRedirectedRef = useRef(false);

  useEffect(() => {
    if (processedRef.current) return;
    processedRef.current = true;

    const nextState = parseCallbackState(
      window.location.hash || "",
      window.location.search || "",
    );

    if (nextState.status !== "empty") {
      window.history.replaceState(null, "", window.location.pathname);
    }

    setState(nextState);
  }, []);

  useEffect(() => {
    if (!state.targetUrl || hasRedirectedRef.current) return;
    const targetUrl = state.targetUrl;
    const timer = window.setTimeout(() => {
      hasRedirectedRef.current = true;
      window.location.assign(targetUrl);
    }, AUTO_REDIRECT_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [state.targetUrl]);

  const handleOpenApp = () => {
    if (!state.targetUrl) return;
    window.location.assign(state.targetUrl);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-white to-[#edf4fe] px-6 py-12 text-[#111827]">
      <div className="flex w-full max-w-[440px] flex-col items-center text-center">
        <Link
          href="/"
          aria-label="VoiceDesk home"
          className="mb-8 inline-flex items-center transition-opacity hover:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black"
        >
          <Image
            src="/voicedesk-mark-black.svg"
            alt="VoiceDesk"
            width={60}
            height={32}
            priority
          />
        </Link>

        {state.status === "loading" && (
          <>
            <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-[#111827] sm:text-[32px]">
              Returning to VoiceDesk
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-[#4b5563]">
              Checking your sign-in details&hellip;
            </p>
          </>
        )}

        {state.status === "ready" && (
          <>
            <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-[#111827] sm:text-[32px]">
              Returning to VoiceDesk
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-[#4b5563]">
              Click Open VoiceDesk below if your browser didn&apos;t open it
              automatically.
            </p>
            <button
              type="button"
              onClick={handleOpenApp}
              className="mt-7 inline-flex cursor-pointer items-center justify-center gap-2.5 rounded-[10px] bg-black px-6 py-3 text-sm font-medium text-white shadow-[0_4px_12px_rgba(0,0,0,0.15)] transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              <WindowsIcon />
              <span>Open VoiceDesk</span>
            </button>
            <Link
              href="/"
              className="mt-5 text-sm text-[#636368] underline underline-offset-4 transition-colors hover:text-black"
            >
              Back to home
            </Link>
          </>
        )}

        {state.status === "error" && (
          <>
            <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-[#111827] sm:text-[32px]">
              {state.errorCode === "access_denied"
                ? "Sign-in cancelled"
                : "Sign-in failed"}
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-[#4b5563]">
              {state.errorDescription ||
                (state.errorCode === "access_denied"
                  ? "Sign-in was cancelled. Return to VoiceDesk to try again."
                  : "Sign-in could not be completed. Return to VoiceDesk to try again.")}
            </p>
            <button
              type="button"
              onClick={handleOpenApp}
              className="mt-7 inline-flex cursor-pointer items-center justify-center gap-2.5 rounded-[10px] bg-black px-6 py-3 text-sm font-medium text-white shadow-[0_4px_12px_rgba(0,0,0,0.15)] transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              <WindowsIcon />
              <span>Open VoiceDesk</span>
            </button>
            <Link
              href="/"
              className="mt-5 text-sm text-[#636368] underline underline-offset-4 transition-colors hover:text-black"
            >
              Back to home
            </Link>
          </>
        )}

        {state.status === "empty" && (
          <>
            <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-[#111827] sm:text-[32px]">
              No sign-in data
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-[#4b5563]">
              No sign-in data found. Return to VoiceDesk to sign in.
            </p>
            <Link
              href="/"
              className="mt-7 inline-flex items-center justify-center rounded-[10px] bg-black px-6 py-3 text-sm font-medium text-white shadow-[0_4px_12px_rgba(0,0,0,0.15)] transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              Back to home
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
