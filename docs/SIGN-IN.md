# Sign-in emails and "Get the app"

## Sign in with an emailed link

The sign-in screen has **Email me a sign-in link**. EA Meet emails a one-time link (and a
6-digit code). It only works for people already invited: nobody can create an account
this way. The screen says the same thing whether or not the email has an account.

### Email sending (needed before real use)

Supabase's built-in email sender is for testing only: about 2 emails an hour, and only
to addresses in your Supabase team. Invites, password resets and sign-in links all use
it. For your team, connect an email service with a free tier (for example Resend or
Brevo) under **Authentication -> Emails -> SMTP Settings**, then raise the hourly limit
under **Authentication -> Rate Limits**.

### Add the code to the email

The link signs you in wherever it opens. The 6-digit code works anywhere, for example to
sign in to the desktop app from an email you read on your phone. In **Authentication ->
Emails -> Templates -> Magic Link**, add a line such as:

    Or enter this code in EA Meet: {{ .Token }}

(Supabase may require your own SMTP from the step above before templates can be edited.)

### Allowed addresses

**Authentication -> URL Configuration -> Redirect URLs** must include every address
EA Meet runs at (for example `http://localhost:5173` and your Cloudflare address),
or the link opens the wrong page.

For the desktop app, also add `eameet://auth-callback`. A sign-in or password-reset email
asked for from the desktop app then opens the desktop app. Without it, Supabase sends
those links to the web app instead, which still works.

### Email links and the desktop app

| Email | Asked for from | The link opens |
|---|---|---|
| Sign-in link, password reset | the web app | the web app |
| Sign-in link, password reset | the desktop app | the desktop app (`eameet://auth-callback`) |
| Invite | an admin, anywhere | the web page "You're invited". On a Windows computer it also offers **Open this in the app** |

An invite always opens the web page first because the new person may not have the desktop
app yet. The invite isn't used up until they press **Set up my account** there or in the app.

## "Get the app"

- **Computers:** a small card at the bottom of the sidebar offers the desktop app for
  Windows. The button downloads the installer from the latest GitHub release of the
  repository named in `VITE_DESKTOP_RELEASES_REPO` (see [desktop/README.md](../desktop/README.md)).
  Until a public release exists, the card says "coming soon". People install it with
  [DESKTOP-USER-GUIDE.md](DESKTOP-USER-GUIDE.md).
- **Phones:** a card at the top of Chats offers "Put EA Meet on your home screen". On
  Android it uses the browser's own Install button; on iPhone it shows the two taps
  (Share, then Add to Home Screen). EA Meet then opens full screen like an app.
- Either card can be hidden for 30 days, and neither shows inside the installed app.
