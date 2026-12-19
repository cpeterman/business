# Books

Private bookkeeping app. The page asks for a passcode before anything loads.

## Layout

- `index.html` is the public sign-in page. The real app is stored inside it, encrypted.
- `src/` holds the readable app. It is git-ignored and is not published.
- `build.mjs` encrypts `src/index.html` into `index.html`.

## Update the app

```
node build.mjs
```

It asks for the passcode, writes `index.html`, and you commit and push that file. If `src/` is missing on a new computer, run `node build.mjs --decrypt` first to rebuild it from the published page.

## Notes

- Data is stored in a separate private repo and synced with an access token kept on each device. See Settings inside the app.
- Use a long passcode. The encrypted page is public, so the passcode is the only protection.
