# 1128hbd LINE AI Worker

This is the server-side chat endpoint for the 1128 birthday phone simulator.

## Character setup

The LINE character is configured as an established fictional boyfriend version of Wen Shangyi, with natural Taiwanese Mandarin, familiar couple dynamics, restrained affection, and clear boundaries against inventing real private-life details. The roleplay uses the project's supplied character traits rather than claiming to reproduce the real person's private personality.

## What it does

- Uses `deepseek-v4-pro` for text-only chat and `deepseek-flash` for turns that include an image, so the character can react to photos and image stickers.
- Sends image inputs as compressed base64 data URLs and validates their format and size on the Worker.
- Keeps the DeepSeek API key on the server as a Cloudflare Worker secret named `DEEPSEEK_API_KEY`.
- Accepts only requests from `https://zzymumu.github.io` in browsers.
- Provides `GET /health` and `POST /chat`.
- Validates the submitted chat history and rejects histories containing more than 10 player messages.
- Keeps the game storyline, affection values, saves, and dates outside the AI endpoint.

The ten-message cap is enforced against the conversation history submitted by the browser. The game UI should also persist its message counter/history locally. This is suitable for a casual birthday feature, but it is not identity-based anti-abuse protection: a visitor who clears browser storage can start a new local conversation. If stronger per-player enforcement is needed, add Cloudflare Turnstile and/or a server-side KV/Durable Object session store.

## Deploy from the Cloudflare dashboard

1. Open https://dash.cloudflare.com/ and sign in or create a free account.
2. Open **Workers & Pages** → **Create application** → **Create Worker**.
3. Give it a name such as `1128hbd-line-ai`.
4. Choose **Deploy**, then open **Edit code**.
5. Replace the starter code with the contents of `worker/index.js` from this repository and save/deploy.
6. Open the Worker **Settings** → **Variables and Secrets** (the exact label may vary) → **Add** → **Secret**.
7. Set the variable name to `DEEPSEEK_API_KEY`, paste the key into the secret value field, and save.
8. Deploy a new version if Cloudflare asks.
9. Test the Worker URL by opening `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/health`. It should return JSON with `ok: true`. Do not paste your API key into a URL or browser code.

After deployment, configure the website's LINE chat client to call:
- `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/chat`

Do not put the DeepSeek API key in `index.html`, GitHub, or any public client-side file.
