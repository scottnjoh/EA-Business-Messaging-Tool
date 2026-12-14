# Calls (audio and video): setup

Calls (module 5) and screen sharing (module 6) use **LiveKit Cloud** to carry the audio and video.
Its free "Build" plan is enough for a team of 2 to 10. It has a hard monthly limit and
never charges you: when the free minutes run out, new calls fail until the next month.
LiveKit also runs its own TURN relays, so calls work behind office firewalls with no
extra service.

The database decides who may join a call (members of the channel, group or DM only),
and the `call-token` function gives LiveKit sign-ins only to those people.

You need: the Supabase project you already have, and about 10 minutes.

## 1. Run the database changes

In Supabase, open **SQL Editor -> New query**, paste the whole of
`supabase/migrations/20261213000005_calls.sql`, and press **Run**.
(Run the earlier files first if you haven't: groups `..._groups.sql`, then files `..._files.sql`.)

## 2. Create a LiveKit project (free)

1. Go to **cloud.livekit.io** and sign up (no card needed for the free plan).
2. Create a project, for example "parley".
3. Open **Settings -> API keys** and create a key. You will see three values:
   - the **URL**, which starts with `wss://` and ends with `.livekit.cloud`
   - the **API key**
   - the **API secret** (shown once: copy it now)

Never paste the API secret into chat, a file in the repo or a `VITE_` variable.

## 3. Add the secrets to Supabase

Supabase -> **Edge Functions -> Secrets** (or Project Settings -> Edge Functions). Add:

| Name | Value |
|---|---|
| `LIVEKIT_URL` | the `wss://...livekit.cloud` URL |
| `LIVEKIT_API_KEY` | the API key |
| `LIVEKIT_API_SECRET` | the API secret |

`ALLOWED_ORIGINS` is shared with the files function: make sure it lists the addresses
you open Parley at, for example `http://localhost:5173`.

## 4. Deploy the `call-token` function

1. Supabase -> **Edge Functions -> Deploy a new function -> Via editor**.
2. Name it exactly `call-token`.
3. Replace the sample code with the whole of `supabase/functions/call-token/index.ts`.
4. Press **Deploy**.
5. Open the function's **Details** and turn **off** "Enforce JWT verification".
   (The function checks who you are itself, and this setting would block the browser's
   pre-flight request.)

## 5. Try it

Open Parley in two browsers (or on your phone), signed in as two people.

- In a DM, press **Call**: the other person sees the incoming call and can accept.
- In a channel or group, press **Start huddle**: everyone in it sees **Join huddle**.
- Allow the microphone when the browser asks. Calls need `https://` or `localhost`.
- Press **Start video** to turn your camera on (the browser asks the first time), and
  **Stop video** to turn it off. Calls start with the camera off.
- During a call, press **Share screen** and pick a screen, window or tab. Everyone in the
  call sees it. Screen sharing works in Chrome, Edge, Firefox and Safari on computers;
  phones can watch but not share. It is only offered where the group's or channel's
  "Screen sharing" permission is on, and the server enforces that too.

## Good to know

- **Video uses more free minutes' bandwidth:** cameras are sent at 540p to keep it light.
  If you deployed `call-token` before video was added, deploy it again so cameras are allowed.
- **Encryption:** audio and video are encrypted between each person and LiveKit (DTLS-SRTP).
  LiveKit's servers could in principle hear it, as with most business call services.
- **Notes** are stored in your Supabase database, visible only to the person who wrote
  them, until they share one to the call chat.
- **Free minutes:** every minute each person is connected counts. A 30-minute call with
  4 people uses 120 minutes. Check the usage page in the LiveKit dashboard.
- If someone closes the tab without hanging up, they drop out of the call after about
  3 minutes, and a call with nobody left in it ends on its own.
