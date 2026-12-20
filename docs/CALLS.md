# Calls (audio, video, screen sharing): setup

Calls go **directly between the people in the call** (WebRTC). There is no call service
to sign up for or pay for. Everyone connects to everyone, which works well for up to
about 6 people in one call (each extra camera adds upload for everyone).

To find each other, the browsers swap short messages over a private Supabase Realtime
channel for that call. Only members of the call's channel, group or DM can join it.

## 1. Run the database change

Supabase -> **SQL Editor -> New query**, paste the whole of
`supabase/migrations/20261218000010_direct_calls.sql`, and press **Run**.
(Calls also need `..._calls.sql` from earlier, which is already in place.)

## 2. Try it

Open EA Meet in two browsers (or on your phone), signed in as two people.

- In a DM, press **Call**: the other person sees the incoming call and can accept.
- In a channel or group, press **Start huddle**: everyone in it sees **Join huddle**.
- Allow the microphone when the browser asks. Calls need `https://` or `localhost`.
- Press **Start video** to turn your camera on, **Stop video** to turn it off.
- Press **Share screen** to share a screen, window or tab (computers only; phones can
  watch). It is only offered where the group's or channel's "Screen sharing" setting is on.

## A relay for networks that block direct calls

Many mobile networks and office firewalls block direct connections. The call then shows
"Can't connect" and nobody hears each other. A TURN relay fixes this. Turnix gives one for
free (10 GB of relayed traffic a month, no card):

1. Sign up at turnix.io. Open **Projects**, create a project (for example "EA Meet"), then
   **API Tokens -> Create new API Token**, and copy the token (it's shown once).
2. In Supabase **SQL Editor**, paste all of `supabase/migrations/20261220000012_turn_relay.sql`,
   replace `PASTE_YOUR_TURNIX_TOKEN_HERE` at the bottom with the token, and press **Run**.
   The result should say **Relay ready**. The token is kept encrypted in Supabase Vault.

The relay is only used when a direct connection fails. To use a different relay instead,
add it by hand:

```sql
insert into public.call_ice_servers (urls, username, credential) values (
  array['turn:HOST:3478', 'turn:HOST:3478?transport=tcp'], 'USERNAME', 'PASSWORD');
```

## Optional upgrade: LiveKit (bigger calls)

For calls with many cameras, a media server (LiveKit) scales better. To switch: create a
LiveKit Cloud project, add the Supabase secrets `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
`LIVEKIT_API_SECRET` and `ALLOWED_ORIGINS`, deploy `supabase/functions/call-token`
(with "Enforce JWT verification" off), and build the app with `VITE_CALL_MEDIA=livekit`.

## Good to know

- **Encryption:** audio, video and screens are encrypted between the browsers (DTLS-SRTP)
  and don't pass through any EA Meet server.
- **Notes** are stored in your Supabase database, visible only to the person who wrote
  them, until they share one to the call chat.
- If someone closes the tab without hanging up, they drop out of the call after about
  3 minutes, and a call with nobody left in it ends on its own.
