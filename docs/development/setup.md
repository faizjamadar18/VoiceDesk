# Run VoiceDesk locally

Use [Node.js 22.17.1](../../.nvmrc) and npm. Run these commands from the repository root. Each app has its own lockfile. Install only the app you want to work on.

## Windows desktop

Use Windows 10 or 11 on x64. You’ll need a microphone and internet access for first sign-in and model downloads.

```powershell
npm --prefix apps/desktop ci
node apps/desktop/node_modules/electron/install.js
if (!(Test-Path apps/desktop/.env.local)) {
    Copy-Item apps/desktop/.env.example apps/desktop/.env.local
}
```

Follow the [authentication guide](authentication.md) to set up Google sign-in. Put the public Supabase URL and publishable key in `apps/desktop/.env.local`, then run `npm run dev:desktop`. Electron serves the callback on port 8765.

Follow [Get started](../../README.md#get-started) from the sign-in step. Test dictation in Notepad first. Agent commands also need a connected language provider.

Run `npm run typecheck:desktop` to check both TypeScript projects or `npm run build:desktop` to build the app. See [Windows packaging](../releasing/windows.md) for the installer.

## Website

```powershell
npm --prefix apps/web ci
npm run dev:web
```

Open the local URL printed by Next.js. Use `npm run lint:web` and `npm run build:web` to check the site. The desktop app runs independently of the web development server.
