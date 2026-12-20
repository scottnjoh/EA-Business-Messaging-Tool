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

### Add the code to the email (for the desktop app)

The link signs you in inside the browser that opens it. The desktop app signs in with
the 6-digit code instead. In **Authentication -> Emails -> Templates -> Magic Link**, add
a line such as:

    Or enter this code in EA Meet: {{ .Token }}

(Supabase may require your own SMTP from the step above before templates can be edited.)

### Allowed addresses

**Authentication -> URL Configuration -> Redirect URLs** must include every address
EA Meet runs at (for example `http://localhost:5173` and your Cloudflare Pages address),
or the link opens the wrong page.

## "Get the app"

- **Computers:** a small card at the bottom of the sidebar offers the desktop app for
  Windows (and Mac once there is a Mac build). The button downloads the installer from
  `web/public/downloads/` (or the address in `VITE_DOWNLOAD_WINDOWS` /
  `VITE_DOWNLOAD_MAC`). Until an installer is there, the card says "coming soon".
- **Phones:** a card at the top of Chats offers "Put EA Meet on your home screen". On
  Android it uses the browser's own Install button; on iPhone it shows the two taps
  (Share, then Add to Home Screen). EA Meet then opens full screen like an app.
- Either card can be hidden for 30 days, and neither shows inside the installed app.
