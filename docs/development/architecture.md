# VoiceDesk architecture

The [Windows app](../../apps/desktop/) runs in Electron. The [Next.js website](../../apps/web/) has its own build and dependencies.

## From speech to action

1. The [main process](../../apps/desktop/src/main/index.ts) manages global shortcuts, microphone capture, and windows. The [speech service](../../apps/desktop/src/main/speech/speech-service.ts) uses the active local or remote model.
2. For **dictation**, the [coordinator](../../apps/desktop/src/main/dictation/coordinator.ts) applies the user’s writing settings and pastes into the focused app. Local formatting still works if model-assisted cleanup is unavailable.
3. For **agent requests**, the [notch controller](../../apps/desktop/src/main/notch-controller.ts) coordinates speech and screen context. The [assistant](../../apps/desktop/src/main/assistant/service.ts) chooses tools and handles confirmation when required.
4. The [React interface](../../apps/desktop/src/renderer/src/) displays results. The [preload bridge](../../apps/desktop/src/preload/index.ts) exposes operations through [shared interfaces](../../apps/desktop/src/shared/types.ts).

## Accounts and storage

Electron hosts the [local API](../../apps/desktop/src/main/assistant/server.ts) and receives the Google sign-in callback. [Supabase Auth](authentication.md) manages accounts. The [account deletion function](../../supabase/functions/delete-account/index.ts) runs in Supabase.

[History](../../apps/desktop/src/main/history/sqlite-store.ts) and [reminders](../../apps/desktop/src/main/scheduling/) use local storage. See [data handling](../../README.md#what-stays-on-your-pc) before testing cloud providers or screen capture with real content.

## Repository map

- [GitHub automation](../../scripts/github/) and [desktop smoke checks](../../scripts/smoke/) live outside the apps.
- [Brand artwork](../assets/brand/) is separate from the [packaged desktop icon](../../apps/desktop/resources/icon.png).
- [Research notes](../research/) record design discussions and may describe earlier implementations.
