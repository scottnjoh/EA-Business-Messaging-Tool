# Invoices

Clients order, get their invoice and tell you they have paid by themselves. You only check that the
money arrived.

## Setting it up (once)

In the console, *Plans and payments → Your details on invoices*: your legal name, address, trade
register (RCCM) and taxpayer number (NIU), phone, email, the VAT rate, and the mobile money numbers
or bank account to pay into. Clients see all of it: never put a password or PIN there.

Until the legal name, the NIU and one way to pay are filled in, orders work without an invoice and
show the "How to pay" text instead.

Ask your accountant two things first:

- **Which VAT rate you charge** (0 or 19.25 in December 2026). Leave it at 0 as long as your company
  can't collect VAT: then no page, order or invoice mentions it. Prices are without VAT; the rate is
  added on the invoice, and the price page says so.
- **Whether your invoices must also go through the tax office's own invoicing system.** The tax
  office says a client can only deduct VAT with an invoice from that system. EA Meet isn't
  connected to it.

## What happens

1. The client registers. The last step shows their quote; the trial starts anyway.
2. Under *Company and billing* they choose the number of people (from 4) and 1, 3, 6 or 12 months, fill in what must be on
   the invoice, and press **Get my invoice**. That is a **pro forma invoice** (`EAM-1001`), on the
   screen and by email, with how to pay.
3. They pay by mobile money or bank, and enter the **reference** from the message on the invoice
   page. You get an email, and the console shows it at the top of the overview.
4. You look for that payment in your own mobile money messages or bank account.
   - **Payment received:** the plan starts at once. The client gets the **final invoice** by email,
     with the next number of the year (`EA-2026-0001`).
   - **Not found:** the client gets an email and can correct the reference.

Anybody can type a reference, so entering one never starts a plan. A reference that was used for
another order is refused. While a payment is being checked, the client is not deactivated for not
paying, and can't cancel or replace the order.

Final invoices are numbered without gaps and never change, also when you or the client later change
an address. Clients find theirs under *Company and billing*; you find all of them on the client's
page in the console. *Print or save as PDF* prints the invoice alone.

A payment agreed by phone is recorded on the client's page (*Record a payment*). The amount you
enter is what you received, VAT included.

There is no credit note yet. If you pay money back, make that document with your accountant.

The rules are in `server/db/migrations/0027_price_per_person_and_invoices.sql`, the tests in
`server/test/invoices.test.mjs`.
