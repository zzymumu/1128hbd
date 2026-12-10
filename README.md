# 1128 · Birthday Phone

A single-page, mobile-first iPhone-inspired phone simulator for the November 28 birthday special.

## Current build

- Lock screen with live local date/time
- Four-digit passcode: **1128**
- iOS-inspired home screen, dock, app icons and app-opening transitions
- Functional home/lock navigation
- LINE-inspired app shell with Home, Chats, VOOM, Calls and Wallet tabs
- LINE chat with the fictional boyfriend character, locally saved conversation history, a 50-message limit, a built-in sticker picker, and photo sending from the device or the in-app photo library
- Text-only LINE turns use DeepSeek V4 Pro; image-containing turns use DeepSeek Flash vision through the Cloudflare Worker
- Photos app with starter images, multi-image upload with per-photo confirmation, full-screen viewing and deletion; all album photos are stored in IndexedDB in that player's browser
- Common app mock screens: Phone, Messages, Safari, Photos, Camera, Calendar, Clock, Settings, Maps, Notes, App Store and Music

The interface uses original CSS/SVG artwork inspired by familiar mobile UI patterns rather than bundled Apple or LINE proprietary assets.

## Run locally

Open `index.html` in a modern browser.

## Publish with GitHub Pages

In the repository, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, select **main** and **/(root)**, then save. GitHub will provide the public Pages URL after the first deployment completes.

## Next step

Add the birthday-special story and LINE conversations after the phone shell is approved.

## iPhone Voice Memos

- The home screen includes an iPhone-style 語音備忘錄 app. Players can browse and play the recordings supplied by the creator; there is no player-side recording, upload, or edit control.
- Creator uploads and deletes are protected by the Worker's signed admin session. Set the GitHub Actions secret ADMIN_PASSWORD in this repository to enable the creator-only management panel. Never place this password in the frontend.
- The Worker deployment token also needs Workers KV Storage: Edit permission. The deployment workflow provisions the dedicated 1128hbd-voice-memos KV namespace and binds it as VOICE_MEMOS_KV.
- Audio uploads support MP3, M4A, AAC, and WAV files up to 12 MB each. The catalog and audio bytes are stored in this project's own KV namespace, separate from 1206.
