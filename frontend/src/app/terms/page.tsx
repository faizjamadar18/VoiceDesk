import Link from "next/link";
import LegalPage, { legalMetadata } from "../_legal/LegalPage";

export const metadata = legalMetadata(
  "terms",
  "Terms for using VoiceDesk.Studio, including dictation, AI assistance, third-party services and account controls.",
);

export default function TermsPage() {
  return (
    <LegalPage
      page="terms"
      intro="These terms apply to the VoiceDesk.Studio website and VoiceDesk.Studio for Windows. By using either, you agree to these terms with Faiz Jamadar, operating as VoiceDesk.Studio."
    >
      <h2>Using VoiceDesk.Studio</h2>
      <p>
        VoiceDesk.Studio lets you dictate, edit text and ask an AI assistant to take
        actions in connected apps. Use it only with accounts, devices and
        content you have permission to access. Get any consent needed before
        recording another person or sharing their information.
      </p>
      <p>
        Do not use VoiceDesk.Studio to break the law, impersonate others, send spam,
        bypass access controls or interfere with other people’s systems.
      </p>

      <h2>Accounts and provider keys</h2>
      <p>
        Keep your sign-in details and API keys private. If you suspect someone
        else has access, secure your sign-in account and revoke any exposed
        keys with the provider that issued them.
      </p>

      <h2>Your content and privacy</h2>
      <p>
        You keep your rights to the content you provide. You authorize
        VoiceDesk.Studio to process that content and share it with the services
        needed for the features you choose. Our{" "}
        <Link href="/privacy">Privacy Policy</Link> explains how this works
        and how to manage your data.
      </p>

      <h2>AI output and actions</h2>
      <p>
        VoiceDesk.Studio can mishear words, misunderstand a request or produce
        inaccurate information. Review important output before relying on it.
        Check recipients, dates and message content before authorizing an
        action. Some actions, such as sending an email, can be hard to undo.
      </p>

      <h2>Third-party services</h2>
      <p>
        Cloud models and connected apps have their own terms, privacy policies
        and usage limits. You are responsible for charges you incur with those
        providers. A provider’s outage or change in permissions can affect
        features that depend on it.
      </p>

      <h2>Stopping use</h2>
      <p>
        You can stop using VoiceDesk.Studio at any time. To close your account,
        choose <strong>Delete account</strong> in your account settings.
        Revoke connected app permissions and cancel any separate provider
        subscriptions directly with those services.
      </p>

      <h2>Changes to these terms</h2>
      <p>
        We publish revisions on this page and update the date above. These
        terms do not limit any rights that applicable law gives you and that
        cannot be waived.
      </p>
    </LegalPage>
  );
}
