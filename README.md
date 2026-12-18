<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/a907c779-9c34-4a40-a3e6-6cad1f26ff8d

## Private inbox

Signed-in students can open **Contact admin** in the header. Super admins share the **Admin inbox** and can start a conversation or warning from **Admin Panel → Student Accounts**. Moderators can use their own conversation. The unread badge counts conversations. Warnings are in-app messages and do not change account status.

The inbox uses Firestore rules deployed separately from the Vercel build. Run the access tests with a local Firebase CLI and compatible Java runtime.

```sh
firebase emulators:exec --only firestore --project demo-uu-chat "npm run test:chat"
```

After reviewing the target project's active rules against `firestore.rules`, publish the rules before releasing the web app.

```sh
firebase deploy --only firestore:rules --project <project-id>
```

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Copy `.env.example` to `.env.local` and set `IMGBB_KEYS` to your comma-separated ImgBB keys. Set `GEMINI_API_KEY` there for Gemini features. Never put real keys in `.env.example` or use a `VITE_` prefix.
3. Run the app:
   `npm run dev`


## GitHub deployments on Vercel

Import the GitHub repository into the uuqnbank Vercel project. Use the directory containing this README as the Root Directory. Vercel builds the frontend into `dist` and serves the Node functions under `api/`.

Set `IMGBB_KEYS` in the Vercel project environment for Production and any Preview environments you use. Restart the local server or redeploy after changing keys. Keep `.env.local` private.

## Question uploads

Example for four keys (replace the placeholders with your own values)

```dotenv
IMGBB_KEYS=key1,key2,key3,key4
```

The server combines `IMGBB_KEYS` and separate `IMGBB_KEY_1` through `IMGBB_KEY_4` variables, ignoring empty and duplicate values. It uses the original `IMGBB_KEY` only if no other keys are configured. Each server instance distributes uploads across its least busy keys and temporarily skips rejected or rate-limited keys. The browser resizes one original at a time and uploads up to two pages concurrently on phones or four on desktop. Failed pages can be retried without uploading successful pages again.

If the upload endpoint rejects a browser-encoded JPEG or remains unreachable after retries, signed-in users can save that page to the existing Firestore `paper_images` backup (680 KB maximum). The app waits for the write to succeed before marking the page ready.

Run `npm test` for local upload tests with simulated ImgBB responses, `npm run lint` for TypeScript checks and `npm run build` for a production build.
