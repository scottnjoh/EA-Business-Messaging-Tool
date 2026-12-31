# Terms and Privacy pages

Both pages are written in French and English, in `web/src/legal/fr.ts` and `en.ts`. They describe
what EA Meet really does, so change them when EA Meet changes (new service, new data, other times
for keeping things).

**They are drafts.** The website doesn't show or link to them until both steps below are done.
The preview shows them with a yellow note and each missing detail marked.

## Putting them into force

1. Have a lawyer check both languages. If the texts change, change both files: a test checks that
   they have the same parts in the same order.
2. In `web/src/legal/details.ts`, fill in `values` and set `approved: true`:

   ```ts
   export const DETAILS: Details = {
     approved: true,
     values: {
       legalName: 'The registered name',
       updated: { en: '1 March 2027', fr: '1er mars 2027' },
       // … one line for each name in BLANKS
     },
   };
   ```

   The pages stay hidden if a single detail is missing.
3. Run the web tests, then publish as usual.

The pages are then at `/#/terms` and `/#/privacy`. The footer, registration, the page where invited
people set up their account, and the page where guests join a call all link to them.

The email address comes from the Platform page (*Contact email*), as everywhere on the website.

## In the texts

`**bold**`, `[[legalName]]` for a detail from `details.ts`, `[[contact]]` for the email address,
`[[terms]]` and `[[privacy]]` for a link to the other page. The sections are numbered by
themselves; some texts mention a section by its number, so check those when you add or remove one.
