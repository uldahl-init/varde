# Varde

An offline web app (PWA) for packing lists, trip planning and practical guides for hiking in Norway. The app itself is in Norwegian and English. "Varde" is a working name.

## Install

Open https://uldahl-init.github.io/varde/ on your phone.

- Android (Chrome): menu → Install app.
- iPhone (Safari): Share → Add to Home Screen.

Open the app once with a connection; after that it works offline. On iPhone, adding it to the home screen is also what keeps your data safe.

## Your data

Everything is stored only in the browser on your phone. There is no account and no server. Use Sikkerhetskopi on Dine lister (share, save as file or copy) and keep the backup somewhere else.

## Privacy

The app makes no requests to other sites. Your position is fetched when you tap a position button and whenever Nødmodus, the emergency page, opens. It stays on the phone unless you send it yourself, for example with the SMS button in Nødmodus. Lists and ordinary notes are stored unencrypted in the browser on your phone. Private notes are encrypted with your password, also in a backup. The backup file as a whole is encrypted only if you give it a password.

## Updates

The app is published from `main` with GitHub Pages. Installed apps update the next time they open with a connection. The version and build number are shown at the bottom of Innstillinger, under Om Varde.

## Development

See [CLAUDE.md](CLAUDE.md) for the structure and rules.

## Licences

- Fonts: SIL Open Font License ([fonts/OFL.txt](fonts/OFL.txt)).
- Knot images: their own licences ([knots/LICENSE.md](knots/LICENSE.md)).
- The project itself has no licence yet (all rights reserved). The code is public to read.
