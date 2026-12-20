# File sharing setup (Cloudflare R2)

EA Meet keeps shared files in Cloudflare R2 (free up to 10 GB of storage, with no
download fees). File bytes go straight between the browser and R2 using links
that expire after a few minutes. The database decides who may get a link.

You need to do this once. It takes about 15 minutes.

## 1. Run the database migration

In Supabase, open the SQL Editor, paste all of
`supabase/migrations/20261212000004_files.sql`, and click Run.

## 2. Create the R2 bucket

1. In the Cloudflare dashboard, open **R2 Object Storage** and click
   **Create bucket**. Name it `parley-files`, choose a location near your team
   (for example Europe), and click Create.
2. Leave **Public access** turned off. Files are only reachable through
   short-lived signed links.
3. In the bucket, open **Settings**, find **CORS policy**, click **Add CORS policy**,
   and paste this. Replace the second address with your live site address once
   you have one:

```json
[
  {
    "AllowedOrigins": ["http://localhost:5173", "https://YOUR-SITE.pages.dev"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

## 3. Create an R2 access key

1. On the R2 overview page, click **Manage API tokens** and then
   **Create API token**.
2. Choose **Object Read & Write** and limit the token to the `parley-files` bucket.
3. Create it, then copy the **Access Key ID** and the **Secret Access Key**.
   They are shown only once. Also note your **Account ID**, which appears on
   the R2 overview page.

These are secrets. Paste them only into Supabase (next step), and never into
chat, the code or a `VITE_` variable.

## 4. Add the secrets to Supabase

In Supabase, open **Edge Functions**, then **Secrets**, and add:

| Name | Value |
|---|---|
| `R2_ACCOUNT_ID` | your Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | the access key ID from step 3 |
| `R2_SECRET_ACCESS_KEY` | the secret access key from step 3 |
| `R2_BUCKET` | `parley-files` |
| `ALLOWED_ORIGINS` | `http://localhost:5173` (add your live address later, separated by a comma) |

## 5. Deploy the "files" function

1. In Supabase, open **Edge Functions** and click **Deploy a new function**, then
   **Via Editor**.
2. Name it exactly `files`.
3. Replace the sample code with everything in `supabase/functions/files/index.ts`,
   then click **Deploy**.
4. Open the function's **Details** and turn **Enforce JWT verification** off.
   The function checks who is signed in itself, which also works with
   Supabase's newer API keys.

## 6. Try it

Restart `npm run dev`, sign in, open a channel, click the paperclip, and send a
file. It should appear in the message and on the Files page.

## How files are kept safe

- Only members of the conversation where a file was shared can download it.
  Every download link expires after 5 minutes.
- Files can be up to 25 MB. Programs, scripts and web pages (`.exe`, `.bat`,
  `.js`, `.html`, `.svg` and similar) are refused, by both the app and the database.
- Only images and PDFs open inside the app. Everything else downloads as a plain
  file, so nothing uploaded can run as a web page in EA Meet.
- The function checks each upload's real size in storage before the file can be sent.
- Deleting a message removes its files right away, and their storage is cleared
  within a day. Uploads that were never sent are also cleared after a day.
- Files aren't virus-scanned. Scanning needs a paid service or a server of our
  own, so ask before adding it. Your computer's antivirus still checks
  everything you download.
