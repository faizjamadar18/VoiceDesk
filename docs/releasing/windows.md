# Windows releases

## Build locally

Complete the [desktop setup](../development/setup.md), then run these commands from the repository root on Windows x64.

```powershell
npm run typecheck:desktop
npm run dist:win
```

[Electron Builder](../../apps/desktop/electron-builder.yml) builds an NSIS installer at `apps/desktop/dist/VoiceDesk-Setup.exe`. This command does not publish a release.

Before distributing a build, try it on a clean Windows account. Check Google sign-in, a fresh model download, dictation into Notepad, and a command with a configured language provider. For an upgrade, check that settings survive the restart.

## Publish from GitHub Actions

The [Windows workflow](../../.github/workflows/windows-release.yml) runs on pushes to `main` in `faizjamadar18/VoiceDesk` that change any of the following files.

- Files under `apps/desktop/` except Markdown files
- Brand assets under `docs/assets/brand/`
- `.github/workflows/windows-release.yml` or `.nvmrc`

Set the Actions repository variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the intended [Supabase project](../development/authentication.md). These values ship in the desktop app. Never substitute a service role key.

The workflow runs focused checks, calculates the [build version](../../apps/desktop/scripts/windows-version.cjs), builds the installer, and verifies the update metadata. It skips publication if the commit already has a release or a newer commit has reached `main`.

Check the [latest release](https://github.com/faizjamadar18/VoiceDesk/releases/latest) for `VoiceDesk-Setup.exe`, `VoiceDesk-Setup.exe.blockmap`, and `latest.yml`. The [desktop updater](../../apps/desktop/src/main/app-updater.ts) checks for updates and waits for the user to download and install them.
