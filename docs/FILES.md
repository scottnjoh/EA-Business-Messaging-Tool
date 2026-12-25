# File sharing

Shared files are kept on your own server's disk, in `/var/lib/ea-meet/files`. There is
nothing to set up: it works as soon as the server runs ([SERVER-SETUP.md](SERVER-SETUP.md)).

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
