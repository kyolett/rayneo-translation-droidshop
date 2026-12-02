# iO Hub

A small Android web app that puts things on **RayNeo iO** glasses the stock app doesn't offer.
To start, it's a live **Vietnamese ⇄ English** conversation translator, plus 20 other languages.

## How it works

There is no official iO SDK. iO Hub posts **phone notifications**, and the RayNeo app
mirrors them to the glasses (the same trick as glasses-hub). It needs no server, account or PC.

```
They speak Vietnamese → phone mic → speech-to-text → translate → notification → RayNeo app → glasses
```

## Features

- **🎧 Listen to them**: keeps listening in their language and sends each sentence, translated, to your glasses.
- **🎤 I'll speak**: you speak your language, and the translation shows in large text on the phone and is read aloud, so you can show or play it to them.
- **Type to translate**: type in either direction.
- **Send**: push any text to the glasses (notes, lists, talking points).
- **Remind me in…**: a quick timer that pops up on the glasses.
- **Display settings**: chars per line (default 70), lines per note (default 2), auto-clear time.

Translation tries Chrome's on-device translator when it's available, then Google Translate's free endpoint, then MyMemory.

## Setup (about 10 minutes, one time)

The app must be served over **https** for the mic and notifications to work. GitHub Pages is free:

1. On github.com, create a new **public** repository, e.g. `io-hub`.
2. **Add file → Upload files**, then drag in every file from this folder (`index.html`, `app.js`, `sw.js`,
   `manifest.webmanifest`, `icon-192.png`, `icon-512.png`). Commit.
3. **Settings → Pages → Source: Deploy from a branch → `main` / root → Save.**
   About a minute later it's live at `https://kyolett.github.io/rayneo-translation-droidshop/`.
4. On your Android phone, open that link in **Chrome** → ⋮ menu → **Install app** (or *Add to Home screen*).
5. Open **iO Hub** from the home screen → **Settings** → **Allow notifications** → **Send test to glasses**.
6. If the test reaches the phone but not the glasses: in the **RayNeo app**, find the notification
   settings and enable **iO Hub** (or **Chrome**, if you didn't install it).
7. Tap **Listen to them** once and allow the microphone.

## Tips and limits

- **Keep the app open on screen while translating.** Android stops web-app speech recognition when the
  screen turns off or the app goes to the background. "Keep screen awake" is on by default.
- Vietnamese speech recognition uses Google's speech service, so you need a data connection.
- Some phones beep each time the mic restarts between sentences. That's Android, not the app.
- For read-aloud in Vietnamese, install the Vietnamese voice: Android Settings → *Text-to-speech* →
  Google → Install voice data → Vietnamese.
- If text gets cut off on the glasses, lower **Chars per line** or **Lines per note**.
- Everything (settings, history) stays on your phone. The only data that leaves it is the text sent for
  translation and the audio for speech recognition.

## Changing it

It's plain HTML and JS, so there's no build step. Edit the files and re-upload them to GitHub.
To add a language, add a line to `LANGS` at the top of `app.js`.
