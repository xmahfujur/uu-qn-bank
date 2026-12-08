<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/a907c779-9c34-4a40-a3e6-6cad1f26ff8d

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set `IMGBB_KEY` in `.env.local` to your ImgBB API key for paper uploads. Set `GEMINI_API_KEY` there for Gemini features.
3. Run the app:
   `npm run dev`


## GitHub deployments on Vercel

Import the GitHub repository into the uuqnbank Vercel project. Use the directory containing this README as the Root Directory. Vercel builds the frontend into `dist` and serves the Node functions under `api/`.

The server reads `IMGBB_KEY` from the Vercel project environment. Once configured for Production, it applies to subsequent production deployments and is shared by all paper uploads. Preview deployments use their own environment settings. Keep `.env.local` private.
