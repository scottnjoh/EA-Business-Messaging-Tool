# Client companies, plans and payment

One EA Meet serves many companies. Each company has its own workspaces, people, messages and
files, and never sees anything of another company. The company that runs EA Meet has no plan,
limits or bills.

## The website

Everyone sees the home page at your address, signed in or not (signed-in people get an
**Open EA Meet** button; the app itself is at `/#/app`): what EA Meet does, the plans,
**Sign in** and **Register your company**. The desktop
app and the app on a phone's home screen skip the website.

The home page is laid out like the pages of the big office tools: the product and a picture of
it, three things it does, every feature by subject, the sizes, and where to go next. Its words
are in `web/src/screens/site/Home.tsx` and its pictures in `web/public/site/` (made-up people and
figures, in English and French). While building, `web/prerender.mjs` puts the finished page into
`index.html`, so visitors see it at once instead of waiting for the app's code.

## How a company joins

1. **Register your company:** they enter a work email and the 6-digit code sent to it.
2. They choose a name and password.
3. They name the company and choose a plan. The free trial starts, and they are its first admin.
4. They paste their colleagues' email addresses. Each colleague gets an invitation.

An admin can also tick **Let anyone with an @company.com address join**. Colleagues then use
*Register your company* with that address and see their company to join. It works only for the
admin's own email domain, never for public ones like gmail.com, and only one company can use a
domain. People an admin removed can't come back this way.

## Your Platform page (only the platform owner)

*Settings → Workspace → Platform*, or `https://your-address/#/platform`:

- **Plans and prices:** each plan has a price a month and, if you like, a lower price for a
  year paid at once. A plan without a price shows "On request" and can't be ordered. The
  [console](CONSOLE.md) offers starting prices in FCFA; one button puts them on the website.
- **How to pay:** the text companies see on their order and in the email, for example your
  bank or mobile money details. Never put a password or PIN there.
- **Contact email:** shown on the website; it also gets a copy of every order.
- **Free trial:** its length (15 days at most), and the most people and GB it allows.
- **New companies can register:** untick it to close registration.
- **Payment received:** press it only when the money has arrived. The plan starts, or is
  extended from its current end date, and the company gets a receipt by email.
- **Pause / Resume** a company. A trial can't be made longer than 15 days.

The [console](CONSOLE.md) has all of this and more: bringing clients on board yourself, activity,
and deactivating clients that don't pay, by hand or by itself.

You see each company's name, contact, numbers and orders. You can't open its messages or files.

## What a plan's end means

| | Chat and calls | Add people, share new files |
|---|---|---|
| Trial or paid | Yes | Yes, up to the plan's limits |
| Ended | Yes | No |
| Paused by you | Read only | No |

Nothing is deleted when a plan ends.

## Not included yet

- **Card or mobile money payment inside the app.** Payments arrive outside EA Meet and you
  confirm them. A payment provider can be connected later.
- **Terms and a privacy notice in force.** Both are drafted, but hidden until you have filled in
  your details and a lawyer has checked them: [LEGAL.md](LEGAL.md). Publish them before real
  customers register.

## Server size

Every company shares the one server. Files and backups share its disk, so add up the storage
you sell before you sell it: [SERVER-SETUP.md](SERVER-SETUP.md), "How big a server".

The rules are in `server/db/migrations/0015_companies.sql`, the emails and registration in
`server/src/companies.mjs`, and the tests in `server/test/companies.test.mjs`.
