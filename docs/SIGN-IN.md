# Sign-in emails and "Get the app"

People join by invitation, or by registering their company ([COMPANIES.md](COMPANIES.md)). Accounts, passwords and sign-in are handled by your own server;
emails go out through your MailerSend account ([SERVER-SETUP.md](SERVER-SETUP.md), step 6).

## The three emails

| Email | Sent when | The link | Works for |
|---|---|---|---|
| **Invite** | An admin adds someone new | Opens "You're invited", where they choose their name and password | 7 days |
| **Password reset** | Someone presses *Forgot password* | Opens "Choose a new password" | 1 hour |
| **Sign-in link** | Someone presses *Email me a sign-in link* | Signs them in; the email also has a 6-digit code | 1 hour |

- Each link works once. Asking again cancels the earlier link of the same kind.
- **Links that never show "expired":** work email (Outlook, Gmail) often opens links to
  check them before the person does. An invite or reset link therefore only opens a page;
  the link is used up when the person presses the button on it.
- The sign-in and forgot-password screens say the same thing whether or not the email has
  an account, and nobody can create an account that way.
- To stop someone flooding an inbox, one address gets at most one email a minute and six
  an hour. Wrong passwords are limited to ten tries in ten minutes.
- The wording of the emails is in `server/src/mail.mjs`.

## Passwords

Nobody is ever sent a password, and no administrator can see or set someone else's: each
person chooses their own, from a link sent to their email address.

**The rule for a new password** (`server/src/passwords.mjs`, and the same in the app's forms,
`web/src/lib/passwordRules.ts`; a server test keeps the two equal):

- 8 to 72 characters, with a capital letter, a small letter and a number;
- not one of the passwords everybody tries first ("Password1", "Azerty123", "P@ssw0rd!"...);
- not the person's own name or email address.

Passwords chosen before this rule keep working: it is only asked of a new one. While someone
types, the form ticks the rules off and says how strong the password is (longer counts most),
and an eye shows what was typed.

**The ways to choose one:**

| Who | How |
|---|---|
| Someone invited | The invitation leads to two steps: name and password, then an offer to turn on two-step sign-in |
| Someone whose invitation is too old | The page asks for their email address and sends a new link by itself (one hour) |
| Someone who forgot it, or never chose one | *Forgot password?* or *Set your password* on the sign-in page |
| Someone signed in | **Settings -> Privacy and security -> Change password**, with the current one |
| An administrator of EA Meet | The console's own guided setup (`docs/CONSOLE.md`) |

Passwords are stored scrambled (bcrypt); nobody, including the owner, can read them. Changing
a password signs the person's other devices out, cancels any emailed links still waiting, and
sends them an email saying so.

## Two-step sign-in

Anyone can turn it on for themselves in **Settings → Privacy and security**. After the
password, an emailed link or an emailed code, EA Meet then asks for the 6-digit code from an
authenticator app on their phone (Google Authenticator, Microsoft Authenticator and others;
all free). The console asks for it too.

- When it is turned on, EA Meet shows ten recovery codes once. Each signs the person in one
  time if they don't have their phone.
- Codes work once. After ten wrong codes in 15 minutes the account waits before trying again.
- The keys are stored encrypted with the server's `FILE_SECRET`. If that setting is ever
  changed, people with two-step sign-in can't sign in until it is turned off for them.
- **Lost phone and lost recovery codes:** first make sure it really is that person (call them
  on a number you know), then turn it off on the server. They sign in with their password again:

```bash
cd /opt/ea-meet/server
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs two-step-off their@email
```

## If email is down

On the server, print a one-time link and give it to the person yourself:

```bash
cd /opt/ea-meet/server
runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs password-link their@email
```

## Email links and the desktop app

Links from emails open the web app. To finish in the Windows app instead:

- **Invite and password reset:** the web page offers **Open this in the app**.
- **Sign-in:** type the 6-digit code from the same email into the desktop app.

## "Get the app"

- **Computers:** a small card at the bottom of the sidebar offers the desktop app for
  Windows. Until a release exists, the card says "coming soon". Where the button
  downloads from is set in `web/.env.production` (see [desktop/README.md](../desktop/README.md)).
  People install it with [DESKTOP-USER-GUIDE.md](DESKTOP-USER-GUIDE.md).
- **Phones:** a card at the top of Chats offers "Put EA Meet on your home screen". On
  Android it uses the browser's own Install button; on iPhone it shows the two taps
  (Share, then Add to Home Screen). EA Meet then opens full screen like an app.
- Either card can be hidden for 30 days, and neither shows inside the installed app.

## Phone alerts

On a phone, **Settings → Notifications → Turn on phone alerts** makes messages, calls,
reminders and meetings show on the lock screen, even when EA Meet is closed.

- **iPhone:** works only after EA Meet is on the home screen (Safari, Share, Add to Home
  Screen), on iOS 16.4 or newer. **Android:** works in Chrome, installed or not.
- While someone is using EA Meet elsewhere (active in the last five minutes), their phone stays quiet.
- Alerts travel through the free service of the phone's browser maker (Google, Apple, Mozilla
  or Microsoft). The text is encrypted for that one phone, so those companies can't read it.
  The server needs outgoing internet access for this, and nothing has to be set up.
- Signing out on the phone stops its alerts. If `FILE_SECRET` is changed, each phone starts
  getting alerts again the next time EA Meet is opened on it.
