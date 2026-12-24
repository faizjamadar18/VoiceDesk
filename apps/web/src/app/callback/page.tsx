import type { Metadata } from "next";
import CallbackClient from "./CallbackClient";

export const metadata: Metadata = {
  title: "Returning to VoiceDesk",
  description: "Return to the VoiceDesk desktop app to finish signing in.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function CallbackPage() {
  return <CallbackClient />;
}
