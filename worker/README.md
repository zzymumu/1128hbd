# 1128hbd LINE AI Worker

This is the server-side chat endpoint for the 1128 birthday phone simulator.

## Character and model behavior

- The LINE character is a fictional boyfriend version of Wen Shangyi, not the real person.
- Text-only turns use `deepseek-v4-pro` for natural Taiwanese Traditional Chinese chat.
- Turns containing a player-sent photo use `deepseek-flash` vision so the character can respond to visible details.
- Built-in stickers are passed as their meaning and label so the character can react naturally.
- The endpoint accepts up to 50 player messages and up to 100 alternating chat-history messages.
- Story progression, dates, affection values, and game saves stay outside the AI endpoint.

The photo album itself is stored in IndexedDB in each player's browser. A photo is sent to the AI service only when the player explicitly chooses it in LINE and confirms sending it; the album is not uploaded or synchronized to a server.

## One-time deployment setup

1. Keep the existing Cloudflare Worker named `1128hbd-line-ai`.
2. In that Worker, keep `DEEPSEEK_API_KEY` configured as a Cloudflare secret. Never put this key in the website or GitHub.
3. Create a Cloudflare API token with permission to edit Workers Scripts for the account.
4. In this GitHub repository, open **Settings → Secrets and variables → Actions** and add:
   - `CLOUDFLARE_API_TOKEN`: the Cloudflare API token
   - `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID
5. After that, changes to `worker/index.js` automatically deploy the Worker through **Deploy LINE AI Worker**. You can also run that workflow manually from the Actions tab.

If those two GitHub secrets are not configured yet, the Worker deployment workflow safely skips deployment. The GitHub Pages website can still deploy independently.

## Health check

After the Worker has been deployed, its health endpoint should return `ok: true`:

`https://1128hbd-line-ai.332128272.workers.dev/health`

The chat endpoint used by the website is:

`https://1128hbd-line-ai.332128272.workers.dev/chat`
