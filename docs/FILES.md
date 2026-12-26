# File sharing

Shared files are kept on your own server's disk, in `/var/lib/ea-meet/files`. There is
nothing to set up: it works as soon as the server runs ([SERVER-SETUP.md](SERVER-SETUP.md)).
Connect a Wasabi bucket and they are kept there, with no limit for paying clients.

## Unlimited storage, with Wasabi

1. In the Wasabi console, create a bucket. Choose the region yourself and keep it **private**.
2. Create a user for EA Meet with an access key that may only use that bucket, not your own
   account's key.
3. On the server:

   ```bash
   bash /opt/ea-meet/server/deploy/setup-storage.sh
   ```

   It asks for the bucket, the region and the key, tries them, and only then saves them in
   `/etc/ea-meet/env`. Type the key there only: never in a chat, an email or the repository.

What changes then:

- **Every shared file goes to the bucket** about a minute after it was sent, and the files you
  already have follow. The files used last also stay on the server (up to 10 GB, `FILES_HERE_GB`),
  so opening them stays quick. Others are fetched when somebody opens them.
- **Paying clients have no storage limit,** and the website says so: the "Unlimited storage"
  block, the price page and the order form. A free trial keeps its own limit. Without a bucket the
  website never makes that promise, and each plan's own GB count.
- **The nightly backup** is stored in the bucket too ([BACKUPS.md](BACKUPS.md)).
- A deleted file can't be opened from that moment. It leaves the server a day later and the
  bucket after 15 days.

The console shows how much is in the bucket and warns you when files can't get there. If Wasabi
doesn't answer, people can still send files and open recent ones; older ones say "try again in a
minute". Don't change to another bucket later: the files would stay behind in the old one.
`cli.mjs test-storage` tries the bucket, and `cli.mjs storage-sync` sends what is waiting.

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
- In the bucket, files have no public address. People always get them through your server, which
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
