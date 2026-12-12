# 1128hbd LINE AI Worker

This is the server-side prompt and response adapter for the 1128 birthday phone simulator.

## Player-owned AI API (BYOK)

- Each player configures their own API provider, API key, model, and optional vision model in the simulator's iPhone **Settings → AI Model Settings**.
- Supported providers: DeepSeek, OpenAI, and custom HTTPS OpenAI-compatible Chat Completions endpoints.
- The Worker does not read or fall back to a maintainer-owned `DEEPSEEK_API_KEY`. A request without a valid player API configuration is rejected.
- Player API credentials are sent to this Worker only with the request, used to call the selected provider, and are not written to Worker secrets, GitHub, or application storage. Do not add request-body logging.
- Players store their configuration in their own browser. The simulator does not sync API keys between devices.
- Image turns use the configured vision model when supplied; otherwise they use the player's selected chat model. The selected model must support image input.

## Player-owned voice API

- Text chat works without voice credentials.
- A player who wants generated voice replies can optionally enter their own GuluGulu/FuwaFuwa TTS API key and voice ID in **AI Model Settings**.
- The Worker does not use a maintainer-owned TTS key or voice ID. Voice generation is skipped when the player has not supplied both values.
- Voice-list requests, when used, must include the player's own TTS API key.

## Uploaded simulator documents

- Players can upload TXT, Markdown, JSON, CSV, PDF, and DOCX files in **LINE → Friend Profile → Character & Story Settings**.
- Files are parsed in the browser and their extracted text is stored in that player's IndexedDB. The original files are not uploaded to the Worker or stored in GitHub.
- Only enabled document text is sent with a chat request as reference context. The Worker limits the combined extracted text to 36,000 characters and does not persist it.
- Uploaded documents can contain character cards, relationship history, world-building, story outlines, and simulator rules. Current explicit player settings take precedence when there is a conflict.

## Existing behavior

- The Worker builds character prompts, applies story settings and memories, normalizes responses to Traditional Chinese, and preserves the existing chat, VOOM, call, and daily-note response formats.
- Story progression, dates, affection values, and game saves stay outside the AI endpoint.
- The endpoint accepts up to 50 player messages and up to 100 alternating chat-history messages.

## Deployment

1. Keep the Cloudflare Worker named `1128hbd-line-ai`.
2. Create a Cloudflare API token scoped to the account with **Workers Scripts: Edit** and **D1: Edit** permissions.
3. In this GitHub repository, open **Settings → Secrets and variables → Actions** and add:
   - `CLOUDFLARE_API_TOKEN`: the Cloudflare API token
   - `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID
4. The **Deploy LINE AI Worker** workflow creates or reuses the `1128hbd-player-social` D1 database, applies `migrations/0001_player_social.sql`, and deploys the Worker with the `DB` binding. Changes to `worker/index.js` or `migrations/**` repeat this process. You can also run the workflow manually from the Actions tab.

## Player-to-player LINE social features

- Players create an account without a phone number or email address. The service assigns a unique `1128-XXXXXXXX` friend ID and displays a one-time recovery code.
- Only a hash of the recovery code and session tokens are stored in D1. The raw recovery code is shown once; players must save it themselves.
- Friend requests, accepted friendships, direct conversations, group conversations, messages, membership roles, read receipts, and expiring group invitation codes are stored in D1.
- Every private conversation and group API checks the authenticated player session and conversation membership. A player cannot read messages from a conversation they do not belong to.
- The browser stores the current session token locally. If browser data is cleared or the player changes devices, they can restore the account using the friend ID and recovery code.

If those two GitHub secrets are not configured, the Worker deployment workflow safely skips deployment. The GitHub Pages website can still deploy independently.

## Health check

After deployment, the health endpoint should return `ok: true`:

`https://1128hbd-line-ai.332128272.workers.dev/health`

The chat endpoint used by the website is:

`https://1128hbd-line-ai.332128272.workers.dev/chat`

The API connection test endpoint is:

`https://1128hbd-line-ai.332128272.workers.dev/test-api`

## Personal NetEase Cloud Music connection

- The 1128 Music app can connect one player's own NetEase Cloud Music account using a logged-in browser Cookie containing MUSIC_U.
- The Cookie is submitted over HTTPS only for the requested account check, playlist, search, or playback-URL request. The Worker does not persist it, add it to Worker secrets, write it to D1, or log request bodies.
- In the browser, the Cookie is encrypted with a device-local, non-extractable AES-GCM key and stored in the simulator's IndexedDB. If that browser cannot persist a CryptoKey, the connection remains memory-only and must be re-entered after closing the page.
- The Worker accepts these requests only from https://zzymumu.github.io and forwards a fixed set of NetEase API operations; it is not a general-purpose proxy.
- Playlist metadata and imported song metadata are stored in the player's local Music library. The raw Cookie and playback URL are not included in the library snapshot.
- Playback uses the URL returned for the connected account at standard quality. If NetEase returns no playable URL because of account rights, copyright, region, or availability, the app reports that result and does not bypass the restriction.
- The current integration is limited to the 1128 project. 1206 has not been modified and will receive a separately isolated integration only after the 1128 test succeeds.