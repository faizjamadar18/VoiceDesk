# VoiceDesk website

This Next.js app serves the VoiceDesk homepage, product demos, [privacy policy](src/app/privacy/page.tsx), and [terms](src/app/terms/page.tsx). The desktop app lives in [apps/desktop](../desktop).

## Local development

Use the [repository’s Node.js version](../../.nvmrc). From the repository root, run

```sh
cd apps/web
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). Start with [the homepage](src/app/page.tsx), [components](src/components), and [public assets](public).

## Build and deploy

Run `npm run lint` and `npm run build` from this directory. Use `npm start` to preview the production build.

Set the hosting project's root directory to `apps/web` so the deployment uses this app's package manifest, lockfile, and Next.js configuration. Install with `npm ci` and build with `npm run build`.
