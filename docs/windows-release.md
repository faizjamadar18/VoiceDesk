# VoiceDesk Windows download checklist

**Goal** — A new user clicks **Download for Windows**, saves `VoiceDesk-Setup.exe`, runs it and completes a real dictation without developer tools or a GitHub login.

**Status** — Planned. Check each box when verified. The first five phases cover the first public download. Automatic updates can wait.

**Budget** — Use an existing Windows PC, a free GitHub account and a public GitHub Releases repository for installers. Keep the application repository private. Direct distribution needs no Microsoft Store account or Windows developer registration. The $0 target covers building and hosting the installer. Website hosting, a custom domain, AI usage and backend services have separate costs or limits.

## Phase 1 — Prepare the app for another PC

- [ ] Confirm the supported Windows versions and CPU architecture. Review redistribution rights for bundled binaries, models and dependencies.
- [ ] Check sign-in, callbacks and account features against production services. Keep intentional local app services working. Remove dependencies on development servers and machine-specific paths.
- [ ] Exclude local environment files, private keys, tokens and personal data. Keep shared provider secrets on a server. Verify which features work for a new free account.
- [x] Verify production speech download settings and interrupted transfer recovery. All six model URLs and the NVIDIA engine served anonymous 16-byte samples. Local tests covered resuming an interrupted transfer and rejecting corrupt data. Confirm actual microphone dictation on a clean PC in Phase 3. VoiceDesk downloads only the selected model from a pinned revision on Hugging Face Hub without requiring an account. Nemotron also downloads its engine separately. Allow for peak disk use during extraction, measured at about 1.14 GB for Parakeet. For each new model release, verify the artifacts first, then update the pinned commit, SHA-256 checksums, file sizes and extraction space requirements together.

**Ready when** the release configuration works without the developer's credentials, model cache or running dev servers.

## Phase 2 — Build the installer locally

- [ ] Configure electron-builder with the NSIS Windows target in `apps/desktop`. Set the VoiceDesk name, stable app ID, version, icon and verified publisher details.
- [ ] Include the compiled app, native modules, required helper executables and runtime resources. Inspect the packaged files for secrets and unnecessary assets.
- [ ] Add a root `npm run dist:win` script that builds and packages the desktop app. This is a proposed command. The existing `npm run build:desktop` only compiles it.
- [ ] Produce `VoiceDesk-Setup.exe` and record the version, source commit, file size and SHA-256 using `Get-FileHash .\VoiceDesk-Setup.exe -Algorithm SHA256` in the output folder.

**Ready when** the installer is reproducible from the documented build steps and each release asset is under GitHub's 2 GiB limit.

## Phase 3 — Test privately on clean Windows

- [ ] Install as a standard user on a fresh PC or VM without Node.js, project files, saved credentials or cached models.
- [ ] Create a new account, grant microphone access, finish model setup and dictate into another app. Restart VoiceDesk and verify settings persist.
- [ ] Check uninstall and reinstall. Record any missing runtime, security warning or installation failure.
- [ ] Decide whether to release an unsigned beta or arrange signing. Unsigned downloads may trigger SmartScreen or be blocked. Disclose this before download. Do not ask users to disable protections. If signing, sign the app and installer, then repeat verification and regenerate the checksum.

**Ready when** a tester can install and use the exact release candidate independently and the publisher has approved public distribution.

## Phase 4 — Publish the installer for free

- [ ] Create a separate public repository such as `voicedesk-releases` with a short README and support information. Keep source code, build credentials and environment files out of it.
- [ ] Draft a GitHub release with a version tag, supported systems, setup notes, known issues and SHA-256. Attach the verified installer as `VoiceDesk-Setup.exe`.
- [ ] Publish and mark it as the latest full release for the stable link below. For a GitHub prerelease, use the specific tag link instead. Anyone with the public link can download it.
- [ ] Download while signed out of GitHub. Verify the filename and SHA-256 against Phase 2, then test the browser-downloaded installer on clean Windows.

Replace `OWNER` and `TAG` with the actual GitHub owner and release tag.

| Use | Download URL |
| --- | --- |
| Latest full release | `https://github.com/OWNER/voicedesk-releases/releases/latest/download/VoiceDesk-Setup.exe` |
| Specific release or beta | `https://github.com/OWNER/voicedesk-releases/releases/download/TAG/VoiceDesk-Setup.exe` |

**Ready when** an unauthenticated browser downloads the verified installer directly.

## Phase 5 — Connect the landing page and launch

- [ ] Store the verified URL in one shared frontend setting. Point the hero, navigation and closing download buttons at it. Replace early-access email links and shipping-soon copy where appropriate.
- [ ] Show supported Windows versions, setup instructions and any unsigned beta notice. Deploy the landing page to a public HTTPS address.
- [ ] Have a new user start on the live page in a private browser window, download, run the installer, sign in and dictate. Record the live URL, release tag, date and result.
- [ ] Keep the last known good version link for rollback. If the first release breaks, pause downloads until a corrected installer passes the same checks.

**Launched when** a new user completes the entire flow from the live page without developer assistance.

## Phase 6 — Maintain future releases

- [ ] For manual updates, bump the version, repeat the build and checks, then publish a new tag with the same installer filename. Verify the latest link or update a pinned beta link.
- [ ] If adding automatic updates, configure electron-updater for the public release feed, publish its generated metadata and matching artifacts, and verify release authenticity. Test an upgrade from the previous installed version, including interrupted downloads and settings preservation.

**Ready when** an existing user can upgrade without losing settings or account data.

See [GitHub release limits](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases), [direct download links](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases) and [Microsoft's SmartScreen guidance](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).
