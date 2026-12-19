# Books

Private bookkeeping app: register, invoices, mileage and reports. Static files on GitHub Pages, with your data kept in a separate private repo.

## How it works

- The page contains no business data. Your business name, clients, invoices and transactions are entered in the app and stored on the device and in your private data repo.
- To see your data on a device, open **Settings → Sync with GitHub** and enter your data repo and an access token. The token stays on that device.
- Anyone who opens the page without a token sees an empty app.

## Update the app

Edit `index.html` (and `store.js`, `sw.js`), bump `VERSION` in `sw.js`, then commit and push.

## Notes

- The token can only read and write the data repo. If it leaks, delete it on GitHub and make a new one.
- Reports summarize what you entered. They are not tax or legal advice.
