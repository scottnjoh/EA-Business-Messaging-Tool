# Calls (audio, video, screen sharing)

Calls go **directly between the people in the call** (WebRTC). There is no call service
to sign up for or pay for. Everyone connects to everyone, which works well for up to
about 6 people in one call (each extra camera adds upload for everyone).

To find each other, the apps swap short set-up messages through your EA Meet server. Only
members of the call's channel, group or DM can join it, and the server stamps who each
message is from.

## Try it

Open EA Meet in two browsers (or on your phone), signed in as two people.

- In a DM, press **Call**: the other person sees the incoming call and can accept.
- In a channel or group, press **Start huddle**: everyone in it sees **Join huddle**.
- Allow the microphone when the browser asks. Calls need `https://` or `localhost`.
- Press **Start video** to turn your camera on, **Stop video** to turn it off.
- Press **Share screen** to share a screen, window or tab (computers only; phones can
  watch). It is only offered where the group's or channel's "Screen sharing" setting is on.

## A relay for networks that block direct calls

Many mobile networks and office firewalls block direct connections. The call then shows
"Can't connect" and nobody hears each other. A relay (TURN) fixes this. It is only used
when a direct connection fails. Choose one:

**A. The hosted relay you already use (Turnix; free for 10 GB of relayed traffic a month).**
Put its API token in `/etc/ea-meet/env` as `TURNIX_API_TOKEN=...` and restart the server
(`sudo systemctl restart ea-meet`). The token stays on the server; the app only ever gets
a short-lived password.

**B. Your own relay on the same server (coturn; free, nothing outside your server).**

```bash
apt-get install -y coturn
cp /opt/ea-meet/server/deploy/turnserver.conf.example /etc/turnserver.conf
nano /etc/turnserver.conf          # set static-auth-secret (openssl rand -hex 32) and realm
ufw allow 3478 && ufw allow 5349/tcp && ufw allow 49160:49200/udp
systemctl enable --now coturn
```

Then in `/etc/ea-meet/env` set `TURN_URLS=turn:meet.example.com:3478` and `TURN_SECRET=`
the same secret, and restart the server. People get a relay password that works for 12
hours. Relayed video uses your server's traffic allowance: one relayed video call is
roughly 1 GB an hour, which the Vultr plan's monthly allowance covers many times over for
a small team. This option has not been tried on a real network yet.

`cli.mjs check` says which relay is set.

## Optional: LiveKit (bigger calls)

For calls with many cameras, a media server (LiveKit) scales better. To switch: set
`LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `/etc/ea-meet/env`, and build
the app with `VITE_CALL_MEDIA=livekit`. Not needed for a small team.

## Good to know

- **Encryption:** audio, video and screens are encrypted between the devices (DTLS-SRTP)
  and don't pass through the EA Meet server. A relay passes the encrypted stream along
  without being able to read it.
- **Notes** are stored in your database, visible only to the person who wrote them, until
  they share one to the call chat.
- If someone closes the tab without hanging up, they drop out of the call after about
  3 minutes, and a call with nobody left in it ends on its own.
