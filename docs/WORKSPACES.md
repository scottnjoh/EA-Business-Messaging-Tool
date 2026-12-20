# Workspaces and sign-in setup (module 8)

EA Meet is invite-only. The **owner** (the first account) creates workspaces. Each workspace has
its own name, picture, people, admins, channels, groups, direct messages and meetings. People
see only the workspaces they're added to, and only the people who share one with them.

Existing data moves into a workspace called **Elite Advisors** when migration 8 runs. Rename it
in Settings -> Workspace.

## Steps in Supabase (once)

1. **SQL Editor:** run `supabase/migrations/20261215000007_files_supabase_storage.sql`, then
   `20261216000008_workspaces.sql`.
2. **Authentication -> Sign In / Providers:** turn **Allow new users to sign up** off. Invites
   from inside the app still work.
3. **Authentication -> Providers -> Email:** minimum password length **6**, and password
   requirements **lowercase, uppercase and digits**. (The app checks the same rule.)
4. **Authentication -> URL Configuration:** Site URL
   `https://ea-meetingapp.business-management-app.workers.dev`, and add
   `https://ea-meetingapp.business-management-app.workers.dev/**` to Redirect URLs.
5. **Your own account:** Authentication -> Users -> **Add user -> Create new user**, with your
   email and a password, and tick **Auto confirm**. The first account ever made is the owner and
   is put in the Elite Advisors workspace as its admin.
   If accounts already existed before migration 8, make yourself the owner in the SQL Editor:
   `update public.profiles set role = 'admin' where email = '<your email>';`
6. **Edge Functions -> invite:** deploy `supabase/functions/invite/index.ts`, turn **Enforce JWT
   verification** off, and set its secrets:
   - `ALLOWED_ORIGINS` = `https://ea-meetingapp.business-management-app.workers.dev`
   - `INVITE_REDIRECT_URL` = `https://ea-meetingapp.business-management-app.workers.dev/#/accept-invite`
   People who already have an account are added without this function; it's only for emailing
   new people.

## Email (MailerSend SMTP)

Supabase's built-in sender only mails your own team and about two emails an hour. Use MailerSend:

1. In MailerSend, add and verify the domain you send from (e.g. `cm-ea.com`). This needs DNS
   records added where that domain is managed. Until it's verified, MailerSend only sends to you.
2. In MailerSend: **Domains -> your domain -> SMTP -> Generate new user**. Keep the page open.
3. In Supabase: **Authentication -> Emails -> SMTP Settings -> Enable custom SMTP** and copy in
   host `smtp.mailersend.net`, port `587`, the SMTP username and password, a sender address on
   the verified domain (e.g. `no-reply@cm-ea.com`) and the sender name `EA Meet`.
   Type the password straight into Supabase. Never paste it into chat, code or a `VITE_` variable.
4. Raise **Authentication -> Rate Limits -> emails per hour** to what you need.
5. **Invite links that never show "expired":** work email (Outlook, Gmail) often opens links
   to check them before the person does, which uses up a normal one-time invite link. In
   **Authentication -> Emails -> Templates -> Invite user**, replace the link's address with:
   `{{ .RedirectTo }}#/accept-invite?token_hash={{ .TokenHash }}&type=invite`
   The link then opens a "Set up my account" page, and only that button uses the invite.

## Who can do what

| | Owner | Workspace admin | Member |
|---|---|---|---|
| Create workspaces | Yes | No | No |
| Rename / set the picture | In workspaces they admin | Yes | No |
| Add or remove people, change roles | In workspaces they admin | Yes | No |
| Create channels | In workspaces they admin | Yes | No |
| Create groups, DMs, meetings | Yes | Yes | Yes |
| Change own password and profile | Yes | Yes | Yes |
