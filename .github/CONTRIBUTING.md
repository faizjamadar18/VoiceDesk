# Contributing to VoiceDesk

Search [existing issues](https://github.com/faizjamadar18/VoiceDesk/issues) before opening a bug report or feature request. For sensitive reports, see [Security](SECURITY.md).

1. Follow the [setup guide](../docs/development/setup.md) for the app you want to change. The [architecture overview](../docs/development/architecture.md) maps user actions to code.
2. Work on a branch. Keep each change focused on one outcome.
3. For behavior changes, start with one failing test of public behavior. Make it pass and run the affected tests. For example, use `npm --prefix apps/desktop test -- src/main/app-updater.test.ts` for the desktop updater.
4. Check the affected app with `npm run typecheck:desktop` or `npm run build:web`. See [project instructions](../AGENTS.md) for the repository workflow.
5. Open a pull request describing the problem, the change, and the commands you ran. Use sample data for screenshots and remove secrets and personal information.

Changes under `apps/desktop/` can trigger a [Windows release](../docs/releasing/windows.md) when merged into the upstream main branch.
