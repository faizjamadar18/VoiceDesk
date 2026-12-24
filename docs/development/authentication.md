# Set up VoiceDesk accounts

Use your existing Supabase project. Existing Supabase Auth users keep their accounts. VoiceDesk no longer copies user records to a separate database. No new public table, Neon project or local PostgreSQL connection is needed.

## Google sign-in

1. In Google Cloud, open the OAuth web client and add `https://<project-ref>.supabase.co/auth/v1/callback` under **Authorized redirect URIs**. Replace `<project-ref>` with your Supabase project reference.
2. In Supabase, open **Authentication → Providers → Google**. Enable Google, enter the Google client ID and client secret, and save.
3. Under **Authentication → URL Configuration → Redirect URLs**, add `https://www.voicedesk.studio/callback`. Keep `http://127.0.0.1:8765/callback` for older installed builds (such as `0.1.3`) and local dev builds.

## Account deletion

In **Edge Functions → Deploy a new function → Via Editor**, name the function `delete-account`. Replace the sample code with [index.ts](../../supabase/functions/delete-account/index.ts), leave JWT verification enabled and deploy.

On newer Supabase projects that issue ES256 JWTs, you may need to turn **Verify JWT** off on the `delete-account` Edge Function. [index.ts](../../supabase/functions/delete-account/index.ts) already verifies the caller's bearer token against `/auth/v1/user`.

The function uses Supabase's built-in `SUPABASE_URL` and the default keys from `SUPABASE_PUBLISHABLE_KEYS` and `SUPABASE_SECRET_KEYS`. Older projects can use the legacy `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Keep server credentials and the Google client secret out of the desktop app.

## Desktop build

Set these two public values in `apps/desktop/.env.local` using the project URL and publishable key from Supabase's **Connect** dialog.

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Restart the development app or rebuild with `npm run build:desktop` after changing them.

To check the setup, sign in with a disposable test account and confirm it appears under **Authentication → Users**. Delete it from VoiceDesk and verify that it disappears from that list and the app signs out. This permanently deletes the test account.
