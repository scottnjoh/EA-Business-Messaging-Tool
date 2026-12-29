# The user manual inside EA Meet

People open it with the **?** in the left menu, from **Settings → Help**, or on a phone from
**Profile → User manual**. It has 13 chapters in English and French, with pictures of the real
screens, a search box, and the button **Report a problem** ([CALLS.md](CALLS.md),
[CONSOLE.md](CONSOLE.md)).

## Where things are

| What | Where |
|---|---|
| The words | `web/src/manual/en.json` and `web/src/manual/fr.json` |
| The pictures | `web/public/manual/en` and `web/public/manual/fr` (about 1.7 MB in all, loaded only when a chapter is opened) |
| The page | `web/src/screens/Manual.tsx` |
| The picture maker | `web/manual-pictures.cjs` |

## Change the words

Each chapter has a title, an introduction, parts, and an optional tip. A part has a picture
(`pic`), numbered `steps` or plain `points`. `**Two stars**` make a button's name bold. Keep the
two languages the same shape: a test fails when a part, a step or a picture exists in one language
only. In French, use the names the buttons really have (they are in `web/src/i18n/fr.json`).

When the numbers on a picture are explained, the steps must stay in the order of the numbers.

## Take the pictures again

Do this when a screen has changed. The pictures show a made-up company (Mbarga & Sons), never
real people or messages. In one window:

```bash
cd web && VITE_API_URL= npx vite --port 5199
```

In another (it needs Playwright and Python's Pillow, and takes about a minute):

```bash
cd web && node manual-pictures.cjs
```

`node manual-pictures.cjs fr call` retakes one picture in one language (several: `call,record`). Look at every picture
before you commit: if a button moved, a number may point at the wrong place. The numbers are set in
the `mark(...)` lines of the script.
