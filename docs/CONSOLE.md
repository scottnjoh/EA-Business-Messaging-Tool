# Platform console

The console is EA Meet's control room for the platform owner. It is a website of its own,
separate from the app (for example `https://console.meet.example.com`), with its own
sign-in page. Only administrators get in: the owner (the first account) and the colleagues they
add, with their EA Meet email and password. It shows names, numbers and payments, never anyone's messages or files.

| Page | What it is for |
| --- | --- |
| **Overview** | What needs attention, clients and people, activity in the last 30 days, the online versions, and the server's memory, disk and last backup |
| **Clients** | Every client: active or deactivated, paid or not, people, messages, last used. Open one to record a payment, activate or deactivate it, give free days, send an invitation again, or keep notes |
| **Agents** | The automatic helpers that run EA Meet (calls, emails, payments, files and backups, client health, updates): does each one work, when it last ran, and what went wrong in the last 30 days. Choose a client at the top to see only theirs. *Check again* refreshes it; it also refreshes itself every minute |
| **New client** | Brings a client on board in five steps: company, plan or free trial, admin and colleagues, channels, check. Everything is made in one go and the invitations go out. This also works while registration on the website is closed |
| **Environments** | Development, Staging and Production: is each one running, a button to open it, and moving versions up or back |
| **Plans and payments** | Payments to check, the rule for clients that don't pay, prices, your details on invoices, registration |
| **Administrators** | Who may open the console: add or remove a colleague |

## Setting it up (once)

1. **Web address.** Add an A record, for example `console.meet`, pointing at the server
   (in Cloudflare: proxy status "DNS only").
2. **On the server:**

   ```bash
   bash /opt/ea-meet/server/deploy/setup-console.sh console.meet.example.com
   ```

   It asks for a GitHub key. Press Enter to skip that: only moving versions between the
   environments needs it. Run the same command again to add it later.

**The GitHub key.** On GitHub: *Settings → Developer settings → Personal access tokens →
Fine-grained tokens → Generate new token*. Repository access: *Only select repositories* →
this repository. Permissions → Repository → **Contents: Read and write**. Expiration: 1 year.
It is typed on the server only and stays in `/etc/ea-meet/env`.

## More than one administrator

An administrator can do everything the owner can: see every client, change prices, record
payments, deactivate clients, and add or remove other administrators.

1. In EA Meet, invite the person to a workspace of your own company, and let them sign in once.
2. Turn on two-step sign-in for your own account (*Settings → Privacy and security*).
3. In the console, open *Administrators*, choose the person and enter your own password.
4. They get an email, *You are now an administrator of EA Meet*, with a button to the console's
   guided setup (`<console address>/#/setup`, `web/src/console/Setup.tsx`). It takes them through:
   their password (the one of their EA Meet account; if they never chose one or forgot it, the
   setup emails a link to choose it), then two-step sign-in, then into the console.

No password is ever sent by email, and you never set one for them. The console's sign-in page
has the same two ways in: *Forgot your password?* and *New administrator? Set up your access*.
Someone who signs in with the right password but without two-step sign-in is taken to that
step instead of being refused.

As soon as there are two administrators, the console opens only for those with two-step
sign-in. Nobody can remove themselves, so one always stays. Whoever leaves your company loses
access at once. All administrators get an email about every change, and the page lists them.

## Agents: where it comes from

Each helper notes its own work in the database (`server/src/agents.mjs`), and the notes are
deleted after 90 days.

- **Calls:** when a call ends, each person's app reports how it went: how long it lasted, whether
  it connected, was cut off or had slow internet, and the kind of device. Not who, and nothing
  that was said. Older apps don't report yet, and neither does a phone that loses its internet for good.
- **Reported by people:** what someone sent with **Report a problem** in EA Meet (a member, or a
  guest in a call): what it is about, their own words, their kind of device and, if they left the
  box ticked, technical details of their device and last call. It is also emailed to the contact
  address, and a reply to that email goes to the person. Press **Dealt with** once it is handled; the
  Overview reminds you while one is open. At most 6 reports an hour from one person.
  (`server/src/problems.mjs`)
- **Emails:** which email went out, or why not. The address is kept only when it failed.
- **The timed helpers:** when each last ran. A helper that hasn't run when it should have shows as
  *Look at this*.

## Places and the size of the server

*Plans and payments → Shared server* shows two numbers: the people really using EA Meet, and
the places promised to clients. Only the first one fills the server; the console warns from
80%. Places in a free trial can be changed for every trial at once (*Payments and
registration → Free trial, most people*), or for one client on its own page. Fewer places never
remove anyone: nobody new can join until there is room again.

## Clients that don't pay

- **By hand:** *Deactivate* stops a client's people from sending messages, calling and
  sharing files. They can still read, and nothing is deleted. *Activate* undoes it.
- **By itself:** under *Plans and payments*, tick *Deactivate them automatically* and choose
  how many days after the plan or trial ended. It is off until you turn it on, and clients
  whose plan had already ended then still get those days.
- The client's admin gets an email a week before the end (while the rule is on), when the
  client is deactivated, and when it is active again.
- Recording a payment activates a client that was deactivated for not paying, at once. A
  client that you deactivated by hand stays off until you press *Activate*.

## Staging and Development

Each is a separate copy of EA Meet on the same server, with its own address, database, files
and accounts. Nothing in it can touch the real one, it is hidden from search engines, and every
page says "test copy". Add an A record for the address first, then:

```bash
bash /opt/ea-meet/server/deploy/setup-instance.sh staging staging.meet.example.com
```

```bash
bash /opt/ea-meet/server/deploy/setup-instance.sh development dev.meet.example.com
```

At the end it prints the command that makes your account there. Stop a copy with
`setup-instance.sh staging off`; its data stays. A copy uses up to 350 MB of memory, so on
a 2 GB server set up Staging only.

## Moving versions

Each environment follows a branch of this repository:

| Environment | Branch | What it is |
| --- | --- | --- |
| Development | `dev` | Where new work lands first |
| Staging | `staging` | Where the owner tests before clients see it (made by the console the first time) |
| Production | `main` | What clients use |

- **Send to Staging** moves everything in Development into Staging; **Promote to Production**
  moves everything in Staging into Production. With automatic updates on
  ([SERVER-SETUP.md](SERVER-SETUP.md)), the server picks it up within about ten minutes.
- **Roll back** puts an environment back as it was before a release. Database changes from
  that release stay in place.
- Which branch a copy follows is in `/etc/ea-meet/branch` and `/etc/ea-meet-staging/branch`.
  Change it with `update.sh`, for example
  `bash /opt/ea-meet-staging/server/deploy/update.sh staging`. If the real one does not follow
  `main`, the console says so, and promoting does not change the live site.
- Database changes (`server/db/migrations/`) are applied by themselves at each update.
- If two branches changed the same lines, the move stops with "merge conflict". A developer
  joins them by hand, then you try again.

## For developers

`cd web`, `npm run dev:console`, and open http://localhost:5174 (demo mode without a server
address: scotty@acme.com, `eameet-demo1`). The server side is `server/src/console.mjs` (versions)
and `server/src/clients.mjs` (clients), with the rules in `server/db/migrations/0016_client_console.sql`.
