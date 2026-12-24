<p align="center">
  <a href="https://www.voicedesk.app/"><img src="apps/desktop/resources/icon.png" width="104" height="104" alt="VoiceDesk app icon"></a>
</p>

<h1 align="center">VoiceDesk</h1>

<p align="center">
  <strong>Write, edit, and control Windows with your voice.</strong>
</p>

<p align="center">
  <a href="https://github.com/faizjamadar18/VoiceDesk/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/faizjamadar18/VoiceDesk?style=flat-square&amp;label=release&amp;color=4169E1"></a>
  <a href="https://github.com/faizjamadar18/VoiceDesk/releases/latest/download/VoiceDesk-Setup.exe"><img alt="Windows 10 and 11, x64" src="https://img.shields.io/badge/Windows-10%20%2F%2011%20%C2%B7%20x64-24292F?style=flat-square"></a>
  <a href="https://github.com/faizjamadar18/VoiceDesk/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/faizjamadar18/VoiceDesk?style=flat-square&amp;logo=github&amp;label=Stars&amp;color=4169E1"></a>
</p>

<p align="center">
  Dictate at your cursor, rewrite a selection, or circle part of your screen and ask about it.<br>
  VoiceDesk opens a small notch above your work so you can stay in the app you’re using.
</p>

<p align="center">
  <strong><a href="https://github.com/faizjamadar18/VoiceDesk/releases/latest/download/VoiceDesk-Setup.exe">Download for Windows</a></strong>
  &nbsp; · &nbsp; <a href="https://www.voicedesk.app/">Website</a>
  &nbsp; · &nbsp; <a href="#get-started">Get started</a>
  &nbsp; · &nbsp; <a href="#models-and-apps">Models and apps</a>
  &nbsp; · &nbsp; <a href="#troubleshooting">Help</a>
  &nbsp; · &nbsp; <a href="#run-from-source">Run from source</a>
</p>

## Get started

You’ll need **Windows 10 or 11 (x64)**, a microphone, a Google account, and an internet connection for sign-in and model downloads.

1. Download [VoiceDesk-Setup.exe](https://github.com/faizjamadar18/VoiceDesk/releases/latest/download/VoiceDesk-Setup.exe), run the installer, and sign in with Google.
2. Complete the microphone and screen capture checks. Choose **Parakeet V2** (recommended) or **Nemotron EN**. Both recognize English on your PC. Let the speech model and voices finish downloading.
3. Test your shortcuts, then open Notepad and click inside a blank document. Hold <kbd>Ctrl</kbd> + <kbd>Shift</kbd>, say **“Let’s meet on Friday to review the launch plan”**, and release. The sentence appears at your cursor.

**Basic dictation works without an API key.** To try Agent Mode, open **Language models**, connect a provider with your own API key, and select a model. In Notepad, select the sentence, hold <kbd>Ctrl</kbd> + <kbd>Alt</kbd>, say **“Make this more formal”**, and release.

### Default shortcuts

| Mode | Shortcut | How to use it |
| --- | --- | --- |
| Dictation | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> | Hold to speak, release to insert text. |
| Hands-free dictation | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> | Press once to start, then again to finish. |
| Agent | <kbd>Ctrl</kbd> + <kbd>Alt</kbd> | Hold to ask a question or give a command. |
| Cancel | <kbd>Esc</kbd> | Discard the current recording. |

Change the dictation and agent shortcuts or select a microphone in **Settings → General**. Dictation and hands-free agent sessions warn you at 19 minutes and stop at 20.

## Everyday workflows

| What you’re doing | Try this |
| --- | --- |
| Writing an email | In **Dictation → Personal Autofill**, save a sign-off under “my signature”. Say the phrase to insert it. |
| Switching between chat and email | Under **Dictation**, pin apps to writing styles, teach VoiceDesk names in **Spelling**, and choose **None**, **Light**, or **Polished** for cleanup. |
| Reading a chart | Hold the agent shortcut, circle two bars, and ask “How much did sales change?” Choose a model that accepts images. |
| Finding a document | Say “Find files named invoice.” Open a result from the notch or browse its folder. |
| Planning your day | Say “Remind me every weekday at 3 PM to check the queue.” Saved reminders run locally while VoiceDesk is running. |
| Preparing a reply | Select a message and ask “Draft a short reply asking for a new meeting time.” Review the draft before sending. |

Agent Mode can also open apps, search the web, check the weather, and create files and folders. Deleting a local file requires confirmation and moves it to the Windows Recycle Bin.

## Models and apps

| Open | What to configure |
| --- | --- |
| **Speech models** | Switch local models, add a cloud transcription key, or point VoiceDesk at an OpenAI-compatible transcription server. |
| **Language models** | Choose the provider for agent requests and optional dictation cleanup. A speech provider key alone won’t enable Agent Mode. |
| **Agent** | Choose a speaking voice and speed, edit remembered preferences, and turn individual actions on or off. |
| **Apps** | Add your Composio API key, then connect each service you want to use. Review confirmation settings for supported actions. |

<details>
<summary><strong>Supported providers and connected actions</strong></summary>

- **Local speech** uses Parakeet V2, Nemotron EN, or Whisper English (Tiny, Base, Small, Medium).
- **Cloud speech** supports Groq, Deepgram, Sarvam, OpenAI, Gemini, and OpenRouter.
- **Language providers** include OpenAI, Anthropic, Groq, Gemini, DeepSeek, OpenRouter, Sarvam, Mistral, and custom endpoints.

| Service | Examples |
| --- | --- |
| Gmail | Read mail, draft, reply, or send |
| Google Calendar | List, create, move, or cancel events |
| Google Drive | Find, create, share, or delete files |
| Slack | Read, send, or schedule messages |
| Notion | Search, read pages, query databases, or create pages |

</details>

### What stays on your PC

Local speech recognition processes audio on your PC. Cloud speech sends audio to the selected provider. Even with local speech, model-assisted cleanup and agent requests can send transcripts, selected text, preferences, or screen images to your language provider. A screenshot can include content outside a circle. Connected services receive the information needed for their actions.

**Dashboard → History** lists previous turns from the local SQLite database. Deleting an entry hides it from history. Signing out leaves local account data in place.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No speech detected | Allow desktop apps to access the microphone in Windows, then check **Settings → General → Select default microphone**. |
| A shortcut does nothing | Choose a different shortcut in **Settings → General** if another app uses the same keys. Test in Notepad. |
| A model download stops | Check your connection and available disk space. Allow room for extraction, then retry in **Speech models**. |
| Dictation works but commands fail | Check the active connection in **Language models**. For screen questions, verify image support. |
| An app action is unavailable | Check the Composio key and the individual service connection in **Apps**. |

[Search existing issues](https://github.com/faizjamadar18/VoiceDesk/issues) or [report a problem](https://github.com/faizjamadar18/VoiceDesk/issues/new?template=bug-report.yml). Include your Windows and VoiceDesk versions, model name, steps to reproduce, and expected and actual results. Remove keys, private transcripts, and identifying details from logs or screenshots.

## Run from source

See the [desktop and web setup guide](docs/development/setup.md) and [architecture overview](docs/development/architecture.md).

Use [Node.js 22.17.1](.nvmrc) on Windows. In PowerShell, start from the repository root.

```powershell
npm --prefix apps/desktop ci
node apps/desktop/node_modules/electron/install.js
```

Copy [`apps/desktop/.env.example`](apps/desktop/.env.example) to `apps/desktop/.env.local` if you don’t already have one. Follow the [Supabase guide](docs/development/authentication.md) to set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` and configure the Google sign-in callback. Keep secrets out of the desktop build.

Run `npm run dev:desktop`. Electron hosts the [local API](apps/desktop/src/main/assistant/server.ts) and sign-in callback at `127.0.0.1:8765`. No separate backend process is needed.

<details>
<summary><strong>How a voice request moves through the app</strong></summary>

The [main process](apps/desktop/src/main/index.ts) coordinates shortcuts, audio, and windows. The [dictation coordinator](apps/desktop/src/main/dictation/coordinator.ts) formats and pastes text. The [notch controller](apps/desktop/src/main/notch-controller.ts) routes commands to the [assistant](apps/desktop/src/main/assistant/service.ts), which selects tools. A [preload bridge](apps/desktop/src/preload/index.ts) connects these services to the [React interface](apps/desktop/src/renderer/src/) through [shared types](apps/desktop/src/shared/types.ts).

To exercise agent recording with a fixed transcript, set `$env:KESTREL_ASR_MODE = "fake"` in a fresh PowerShell session before starting the app. The microphone still records, but the agent receives “open notepad”. Close the session to clear the override.

</details>

<details>
<summary><strong>Check, build, and package</strong></summary>

```powershell
npm run typecheck:desktop
npm --prefix apps/desktop test -- src/main/app-updater.test.ts
npm run build:desktop
npm run dist:win
```

Replace the example test path with the file relevant to your change. Packaging creates `apps/desktop/dist/VoiceDesk-Setup.exe`. The [Windows release workflow](docs/releasing/windows.md) runs on pushes to the upstream `main` branch that affect the desktop build, brand assets, Node version, or release workflow.

</details>

## Contributing

Read the [contribution guide](.github/CONTRIBUTING.md) for focused tests and pull requests. For sensitive issues, follow the [security reporting guide](.github/SECURITY.md).

## Thanks for starring VoiceDesk

[![GitHub avatars of people who starred VoiceDesk](https://raw.githubusercontent.com/faizjamadar18/VoiceDesk/stargazers/stargazers.svg)](https://github.com/faizjamadar18/VoiceDesk/stargazers)

## Star history

<a href="https://www.star-history.com/#faizjamadar18/VoiceDesk&amp;Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=faizjamadar18/VoiceDesk&amp;type=Date&amp;theme=dark">
    <img src="https://api.star-history.com/svg?repos=faizjamadar18/VoiceDesk&amp;type=Date" alt="GitHub stars earned by VoiceDesk over time" width="100%">
  </picture>
</a>
