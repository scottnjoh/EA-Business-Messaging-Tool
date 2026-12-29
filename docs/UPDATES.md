# Telling people about updates

## "A new version of EA Meet is ready"

When a newer version is there, an open EA Meet shows a small card: what changed in a few
lines, **Update now** and **Later**. The same on the website, on phones and in the Windows app.

- In a browser or on a phone, **Update now** starts EA Meet again with the new version. In the
  Windows app it downloads and installs it. People stay signed in.
- It never shows during a call, and asks first if somebody has started writing something.
- If EA Meet was updated without the card (the Windows app does that while nobody uses it),
  it says once what changed.
- Browsers look for a newer version every 10 minutes while EA Meet is on the screen; the
  Windows app every half hour.

**With every change people can notice,** add an entry at the top of `web/src/whatsNew.json`:
the next number, the date, and one to four short lines in English and in French, in plain
words. Changes that haven't been pushed yet share one entry. Without an entry there is no
card, and the change arrives the next time EA Meet is opened. Keep the 15 newest entries.

# #ea-meet-updates

Every workspace has a **#ea-meet-updates** channel. Each time the server is updated to a
newer version of `main` (`sudo /opt/ea-meet/server/deploy/update.sh`, see
[SERVER-SETUP.md](SERVER-SETUP.md), by hand or automatically), a message there lists what's new, one line per
change, taken from the commit titles. Everyone gets the usual new-message alert. Only
admins can post in the channel; members can reply in threads.

There is nothing to set up. (On a brand-new server the channel appears with the first
update note.)

## Day to day

- To leave a change out, put `[no announce]` in its commit message.
- To post your own note, on the server:

  ```bash
  cd /opt/ea-meet/server
  runuser -u eameet -- node --env-file=/etc/ea-meet/env cli.mjs announce --message "Your note"
  ```

- The same update is never announced twice.
