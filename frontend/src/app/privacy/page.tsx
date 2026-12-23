import LegalPage, { legalMetadata } from "../_legal/LegalPage";

export const metadata = legalMetadata(
  "privacy",
  "How VoiceDesk.Studio handles Google sign-in, voice recordings, connected apps and local history, and how to delete your account.",
);

export default function PrivacyPage() {
  return (
    <LegalPage
      page="privacy"
      intro="This policy explains what VoiceDesk.Studio uses when you visit our website or use VoiceDesk.Studio for Windows, what stays on your PC and what goes to other services."
    >
      <h2>Your account and Google sign-in</h2>
      <p>
        We use Supabase to manage sign-in by email or Google. When you choose
        Google, Google shares your account identifier, email address and available
        profile details, such as your name and profile photo, with Supabase.
        We use these details to identify your account, sign you in and display
        your profile.
      </p>
      <p>
        Supabase stores your account details while your account is active.
        VoiceDesk.Studio saves your profile and session tokens on your PC so you can
        stay signed in. Signing out clears the saved session. Google sign-in
        alone gives VoiceDesk.Studio no access to your Gmail, Calendar or Drive.
      </p>

      <h2>Speech and AI requests</h2>
      <p>
        VoiceDesk.Studio uses your microphone for dictation and spoken requests. When
        you select a local speech model, it transcribes audio on your PC. If
        you choose a cloud speech provider, VoiceDesk.Studio sends the audio to that
        provider for transcription.
      </p>
      <p>
        Even with local transcription, a request to edit text or use the
        assistant can send your transcript, selected text, conversation context
        or screenshots to the AI provider you configured. The provider uses
        this information to process the request. Review its data and retention
        settings before sharing sensitive information.
      </p>

      <h2>Apps you connect</h2>
      <p>
        You can separately authorize integrations through Composio. Depending
        on your permissions, VoiceDesk.Studio can search Drive files, read or send
        email and manage calendar events. Composio and the connected service
        process the instructions and data needed for the action. Relevant
        results, such as an email you ask to summarize, may also go to your AI
        provider and appear in your history.
      </p>
      <p>
        To withdraw Google access, review and remove the relevant connection
        in your <a href="https://myaccount.google.com/connections">Google Account</a>.
        Removing access stops future access through that connection. It leaves
        your VoiceDesk.Studio account and previously saved data in place.
      </p>

      <h2>Local history and account deletion</h2>
      <p>
        VoiceDesk.Studio stores settings, saved provider keys, conversation history
        and reminders on your PC. You can remove individual entries in History.
        Protect access to your Windows account and sign out on shared devices.
      </p>
      <p>
        To delete your VoiceDesk.Studio account, choose <strong>Delete account</strong>{" "}
        in your account settings and follow the confirmation steps. After
        Supabase confirms deletion, VoiceDesk.Studio removes that account’s history,
        reminders and notifications from the current PC. Device settings, saved
        keys, copies on other devices and records held by external services
        may remain. Manage these separately with the device or service involved.
      </p>

      <h2>Website and support</h2>
      <p>
        We use Vercel Web Analytics to understand which pages people visit.
        If you email us, we use your address and the information you share to
        answer your request. Please leave passwords and API keys out of emails.
      </p>
      <p>
        To request access, corrections or deletion of personal information,
        use the contact below. We update the date on this page when this policy
        changes.
      </p>
    </LegalPage>
  );
}
