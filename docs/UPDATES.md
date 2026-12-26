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
