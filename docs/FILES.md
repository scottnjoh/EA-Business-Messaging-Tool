# File sharing

Shared files are kept on your own server's disk, in `/var/lib/ea-meet/files`. There is
nothing to set up: it works as soon as the server runs ([SERVER-SETUP.md](SERVER-SETUP.md)).
Connect Wasabi and they are kept there, in a separate bucket for each company, with no limit for
paying clients.

## Unlimited storage, with Wasabi

You don't make any buckets: EA Meet does. In the Wasabi console, once:

1. **Policies → Create Policy.** Name it `ea-meet`, and paste this. It lets EA Meet use only buckets
   whose name starts with `ea-meet-cm-`, and never delete one. Use another name if you like, in both places:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": "s3:*", "Resource": "arn:aws:s3:::ea-meet-cm-*" },
       { "Effect": "Deny", "Action": "s3:DeleteBucket", "Resource": "arn:aws:s3:::ea-meet-cm-*" }
     ]
   }
   ```

2. **Users → Create User.** Name it `ea-meet`, choose *Programmatic (create API key)*, attach only that
   policy, and keep the access key and secret key it shows. Never use your own account's key.
3. On the server:

   ```bash
   bash /opt/ea-meet/server/deploy/setup-storage.sh
   ```

   It asks for the name (`ea-meet-cm`), the region and the key. It makes the first bucket, tries it,
   checks that strangers can't look into it, and only then saves the key in `/etc/ea-meet/env`. Type
   the key there only: never in a chat, an email or the repository.

What changes then:

- **Each client has its own bucket, with its name on it,** made when it shares its first file. See
  "What you see at Wasabi" below. Backups have one more, `ea-meet-cm-backups`.
- **Every shared file goes to its company's bucket** about a minute after it was sent, and the files
  you already have follow. The files used last also stay on the server (up to 10 GB,
  `FILES_HERE_GB`), so opening them stays quick. Others are fetched when somebody opens them.
- **Paying clients have no storage limit,** and the website says so: the "Unlimited storage"
  block, the price page and the order form. A free trial keeps its own limit. Without Wasabi the
  website never makes that promise, and each plan's own GB count.
- **The nightly backup** is stored there too ([BACKUPS.md](BACKUPS.md)). It holds the database of
  all companies together, because messages are in one database.
- A deleted file can't be opened from that moment. It leaves the server a day later and the
  bucket after 15 days.

EA Meet's server uses one key for all buckets, and checks who may open each file.

Wasabi allows 1,000 buckets for each account; ask its support for more before you get there. The
console shows how many there are, and warns you when files can't get there: they then stay on the
server and are tried again every minute. If Wasabi doesn't answer, people can still send files and
open recent ones; older ones say "try again in a minute". Don't change the name later: the files
would stay behind in the old buckets. `cli.mjs test-storage` tries the connection, and
`cli.mjs storage-sync` sends what is waiting.

## What you see at Wasabi

This is the rule for how everything is named and sorted (the storage policy):

```
ea-meet-cm-douala-print-1f2e3d4c          one bucket for each client: its name and client number
  00-CLIENT-PROFILE.txt                   who the client is, its status, and what is stored
  PDF/                                    the kind of document
    2026-12/                              the month
      2026-12-26/                         the day
        14-05-33_3f2a9c1b7d04.pdf         the time it was shared, and a short code
ea-meet-cm-backups                        the nightly backups, for 14 days
```

- **Kinds:** PDF, Word, Spreadsheets, Presentations, Images, Audio, Video, Text, Archives, Other,
  and **Call recordings** for what "Record" in a call saves ([CALLS.md](CALLS.md)).
- **Times** are Cameroon's. Lists sort by month, day and time by themselves.
- **The profile** gives the client's name, number, country, start date and status, and for each kind
  how many files, their size, and the first and last day. It follows changes within a few hours.
- **Names of documents, chats and people are left out on purpose:** they are the client's private business.
  They are on the Files page in EA Meet, for the members of each chat.
- **A bucket can't be renamed.** When a client changes its name, the bucket keeps the old one and the
  profile shows the new one. The client number stays the same.
- **Only look.** What you rename, move or delete there no longer opens in EA Meet.

Files stored before this (version 0.3.39) move to their new place by themselves. The first bucket, with
only a number for its name, is then empty: you can delete it at Wasabi.

## How it works

1. The app asks the database to reserve the upload. The database checks that you are a
   member of the conversation, that files are allowed there, the size and the file type.
2. The app sends the bytes to the server, which accepts them only for your own reserved
   upload and checks that the size is exactly what was announced.
3. The file is attached when the message is sent.
4. To open or download, the server gives a link that works for 5 minutes, and only to
   people who can see that conversation.

## How files are kept safe

- Only members of the conversation where a file was shared can download it. Files are
  not reachable by guessing an address: every link is signed by the server and expires.
- Files can be up to 25 MB. Programs, scripts and web pages (`.exe`, `.bat`, `.js`,
  `.html`, `.svg` and similar) are refused, by both the app and the database.
- Only images and PDFs open inside the app. Everything else downloads as a plain file, so
  nothing uploaded can run as a web page in EA Meet. Word and Excel previews are drawn by
  the app itself from the downloaded file.
- At Wasabi, files have no public address. People always get them through your server, which
  checks who they are first.
- Deleting a message or a file makes it unreachable at once. Its bytes are removed from
  the server's disk a day later (so last night's backup still has it if it was a
  mistake). Uploads that were never sent are cleared the same way.
- Profile pictures and workspace logos are public addresses on the server (PNG, JPG or
  WebP up to 2 MB; the server checks that the bytes really are an image).
- Files aren't virus-scanned. Your computer's antivirus still checks everything you download.

## Space

The Files page and Settings show how much the workspace uses. On the server:
`du -sh /var/lib/ea-meet` shows the total, and the server check
(`cli.mjs check`) shows how much disk is free.
