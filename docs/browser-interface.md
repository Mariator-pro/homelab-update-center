# Browser interface

[Back to the README](../README.md)

Besides the desktop app, Homelab Update Center can run in your web browser. It needs the app [running from source](development.md#running-from-source) (Node.js and `npm install`).

```sh
npm start
```

Builds the interface, starts the server on `localhost` on a free port and opens the browser, with the same pages as the desktop app. Leave the terminal open while you use it; it shows what the server does. To stop, press `Ctrl + C` in that terminal; runs still going finish first.

If the app or `npm start` already runs, `npm start` only opens it in the browser. The desktop app does not start while `npm start` runs; stop that first. Language, theme and the collapsed sidebar are kept in the [data folder](../README.md#-your-data), so they stay the same in the browser and in the desktop app.

The address it opens carries a key for this start behind `#`; without it other web pages and programs on the computer cannot use the interface, and the browser never sends it anywhere. The address changes with every start, so open the interface with `npm start` rather than from a bookmark.

Everything else works as described in the [README](../README.md#-usage). `npm run cli -- ui` from the [command line](command-line.md) does the same as `npm start`, without building first.
