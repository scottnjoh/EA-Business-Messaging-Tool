# English and French

EA Meet and its website are in English and French.

## Choosing the language

- **First visit:** EA Meet follows the browser's language. French browsers get French, all others English.
- **On the website and sign-in page:** the button named after the other language ("Français" or "English").
- **In EA Meet:** Settings → Appearance → Language. It can't be changed during a call, because the page starts again.

The choice is kept on each device.

## What is in French

- Every screen of the app and the website, with French dates, numbers and file sizes.
- Messages from the server, such as "That code is wrong".
- Emails and phone alerts. The server remembers the language each person last used. A new person is written to in the language of whoever invited them.
- The Windows app's tray menu and Save window.

## What stays as it is

- What people write: messages, names, files, meeting titles, and your payment instructions.
- The names of the plans (Starter, Team, …).
- The Terms and Privacy pages have a full text in each language, in `web/src/legal` ([LEGAL.md](LEGAL.md)).
- The owner's console, and the update posts in #ea-meet-updates: English only.

## For developers: how it works

Screens are written in plain English, with nothing special to add. While building, `web/i18n/plugin.mjs` finds each
text that has a French entry in `web/src/i18n/fr.json` and turns it into a look-up. The French file is only downloaded
when French is chosen.

After adding or changing a text, run the web tests. `i18n/french.test.mjs` lists what has no French yet. Add it like this,
from `web/`:

```bash
node i18n/add.mjs <<'END'
Save settings|Enregistrer les réglages
Hello {0}!|Bonjour {0} !
#member|members|membre|membres
server:That code is wrong.|Ce code est faux.
END
```

- `{0}`, `{1}` stand for values, such as a name.
- `#` marks a word with a plural, used with `count(n, 'member', 'members')`.
- `server:` marks a message that comes from the server. The server itself always writes English.
- Use normal spaces: EA Meet adds the French non-breaking ones.
- A lower-case word on its own isn't recognised as a text. Write `tr('group')`.
- Don't glue words together (`kind + ' call'`) or compare a shown text in code (`label === 'Today'`): neither works in French.

Emails are in `server/src/mail.mjs` (English) and `server/src/mail.fr.mjs` (French), phone alerts in `server/src/alerts.mjs`.
