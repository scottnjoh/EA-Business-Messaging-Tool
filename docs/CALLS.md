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

## What you hear

| Moment | Sound |
|---|---|
| You call someone | Two soft taps, until they answer |
| Call picked up, a guest is waiting | A round, rising tone |
| Someone joins, leaves, or raises a hand | Two or three taps of wood |
| Your microphone goes off or on | One tap |
| The call ends | Three falling taps |
| Another call comes in during a call | Two taps every 5 seconds, not the full ringtone |

People who were already there when you came in make no sound. **Speaker** off silences these
too, and **Settings → Notifications → Sounds** turns them off for good. The sounds are lists of
notes in `web/src/lib/sounds.ts`; when each one plays is in `web/src/lib/callSounds.ts`.

## Your computer's sound

Sharing your screen never shares your computer's sound by itself. While you share, press
**Include sound** next to *Stop sharing*, choose the screen or tab again and tick **Also share
audio**: the others then hear the video or music. **Stop sound** ends it; your picture stays.
It works in Chrome, Edge and the Windows app. Older versions of them can only share the sound
of one browser tab, so that nobody hears their own voice back.

A video you play without sharing its sound can still reach the others through your speakers and
your microphone. EA Meet asks the browser to take everything the computer plays out of your
microphone (`echoCancellation: "all"`, Chrome and Edge 141 or later), but not every browser or
device can, and then only the voices of the call are taken out. The Windows app switches that
filter on in its own browser engine (`--enable-features=GetUserMediaEchoCancellationModes,
SystemLoopbackAsAecReference` in `desktop/src-tauri/tauri.conf.json`). Headphones always prevent it.

**To know what a device really does:** Settings -> Calls and audio -> *Copy call details* (or
"Report a problem" during the call). The line `microphone: echo all …` means everything the
computer plays is taken out; `echo true` means only the call's voices are. The line above it
says which EA Meet it is (Windows app and version, or browser) and, in the Windows app, whether
the small call window opened when it was asked for.

## While you use another program

The sound of a call goes on when EA Meet is behind another program, minimised or in the tray.
If a pause key or another program pauses it, EA Meet starts it again; if the chosen headset is
unplugged, the call goes on through the computer's own speaker.

A small window keeps the call in sight: who speaks (or their camera, or the screen they share),
the time, **Mute**, **Open call** and hang up.

| | When it opens |
|---|---|
| **Windows app** | By itself, when another program is in front. It sits in the bottom right corner and can be dragged. The **x** hides it until your next call. |
| **Chrome and Edge on a computer** | With the button at the top of the call screen, for members and guests. Chrome may also open it by itself when you go to another tab, and may ask you first. A browser doesn't let a page open it when you go to another *program*. |
| **Android phones (Chrome), Safari** | With the small-window button of the call screen: the phone's own floating picture, which shows who speaks (or their camera or screen), the name and the time. See *On a phone* below. |
| **Firefox, an iPhone's home screen** | Not there; the sound goes on in Firefox on a computer. |

Settings -> Calls and audio -> **Show a small call window when I leave EA Meet during a call**
switches the automatic part off. In the Windows app, people you share your screen with don't
see the small window (Windows 10 version 2004 or later).

How it is made: `web/src/screens/calls/FloatingCall.tsx`. In the Windows app it is a second
window (`web/call.html`, opened by `show_call_window` in `desktop/src-tauri/src/main.rs`) that
only draws what the main window sends it; the call stays in the main window.

## On a phone

EA Meet on a phone is a web app, so the phone's browser decides what a call may do once you
leave it (`web/src/lib/phoneCall.ts`).

| | Android (Chrome, or EA Meet installed from Chrome) | iPhone: Safari | iPhone: EA Meet on the home screen |
|---|---|---|---|
| **The screen** | Stays on during a call | Stays on | Stays on (iOS 18.4 or later) |
| **You switch to another app** | The call goes on; the camera stops until you are back | The sound goes on, by Apple's own account of Safari | **The iPhone turns the microphone off**, and usually the sound too |
| **A small picture on top of other apps** | Yes: press the small-window button first | Yes | No: the iPhone refuses it there |

- On an iPhone's home screen, the others see "Using another app" under the person's name, and the
  person is told why when they come back. Nothing in a web app can change this; a real app from
  the App Store could (it needs Apple's paid developer account).
- The small picture has no buttons of EA Meet's own: a phone only floats a video. Tap it to come
  back. Some Android phones add a microphone and a hang-up button to it.
- None of this could be tried on real phones while it was written: try it on yours.

## What a call needs from the internet connection

Measured between two browsers on 26 December 2026, each way and per person you are connected to:

| Call | Speed each way | Data used, both ways |
|---|---|---|
| Sound only | about 40 kbps; still clear on a 64 kbps line | about 35 MB an hour |
| Video, two people | up to about 750 kbps | up to about 650 MB an hour |
| Video, 3 to 4 people | up to 400 kbps for each other person | more with every camera |
| Shared screen | up to 1,500 kbps with two people | depends on what moves |

**Sound goes first.** When the line can't carry both, EA Meet pauses the camera to that person,
says so on the screen, and tries again by itself after 20 seconds (later if that was too early).
The two people need not have the same line: only the pictures that pass the slow one stop.

**After a cut** (Wi-Fi to mobile data, a lift) the call is set up again every few seconds until it works.

**Joining:** one side always makes the first offer. Before 26 December 2026 both could do so in the
same instant, and Chrome then sometimes never connected them (about one join in five in our tests).

**Was a call bad?** The person presses **Report a problem**: the small triangle in the call, the
button on the Calls page, or in **Settings → Help**. After a call that went badly, EA Meet offers
it by itself. The report goes to the contact email and to the console's **Agents** page, with the
call's details (no names, no messages). The "line" part tells the reason: sound lost above 5%,
more than 500 ms, or less than 100 kbps to send is a poor connection. **Settings → Calls and
audio** can still copy the details of the last call on that device.

For developers: `web/src/lib/callLine.ts`.

## iPhone, Android, Windows and Mac together

- **Sound** is Opus on every device.
- **Video** is VP8, which every browser that can make calls has. EA Meet asks for it first, because
  left alone an iPhone may choose H.264, which some Android phones can't make. If a device
  has a surprise in store, the browsers agree on another format they share.
- **Interruptions:** if a phone call or another app takes the microphone, EA Meet opens it again, or
  does so when you come back to EA Meet. If the camera is taken, press **Start video** again.
- **Phones can't share their screen,** and iPhones don't let a website choose the loudspeaker.
- **Shared files:** an iPhone's HEIC photos are sent as JPEG from the iPhone. An iPhone's HEVC videos
  don't play in every Windows or Android browser: EA Meet says so, and the file can be downloaded.

The call's details show the formats in use (for example "sending opus, VP8").
For developers: `web/src/lib/codecs.ts` and `web/src/lib/photos.ts`.

## Background blur

Press **Blur background** on your own picture in a call, or turn on **Blur my background in
video calls** in **Settings → Calls and audio**. It is off until someone turns it on, and EA
Meet remembers the choice on that device. Guests have the button too.

- The blur is made on the person's own device, by Google's free MediaPipe. It is built into
  EA Meet: no picture goes to Google, and the server does no extra work.
- The first time, the browser downloads about 4 MB from your EA Meet server and keeps it. The
  Windows app already has it, which makes its installer about 3 MB bigger.
- On a slow computer the video gets less smooth. Turn blur off if that happens.
- If blur is on but can't work on a device, the video stays off and EA Meet says why, so
  nobody shows their room by accident.
- The edges aren't perfect: fast movements or things held in the hand can blur or show briefly.
- Not available with LiveKit (further down).

For developers: `web/src/lib/camera.ts` and `web/src/lib/blur/`. MediaPipe Tasks Vision
(`@mediapipe/tasks-vision`) and `person.tflite` (Google's "selfie segmenter", from
`storage.googleapis.com/mediapipe-models`) are under the Apache License 2.0.

## Guests: joining by link, without an account

- **In a call:** press **Add people → Copy guest link** and send the link (WhatsApp, email...).
- **For a planned meeting:** open the meeting's details and press **Copy guest link**.

Whoever opens the link types a name and waits. Everyone in the call sees "wants to join" and
can press **Let in** or **Refuse**. A guest can talk, use the camera, share a screen (where
the chat allows it), raise a hand and react. Press **Remove** under their name to take them out.

What a guest can see: the names, pictures and sound of the people in that one call, and
screens shared in it. Not the chat, its name, files, notes or other people of the company.

- A call's link ends with the call. A meeting's link works from an hour before the meeting
  until four hours after it. **Stop this link** ends it sooner; the next copy is a new link.
- A link also stops when the person who made it leaves the chat, or the company is paused.
- At most 10 guests per call, waiting ones included. Calls stay best with up to about 6 people.
- Guests type their own name, so it is always marked "Guest". Let in only people you expect.
- Guests are often on other networks: set up the relay below first.
- Guests always join in the browser. Not available with LiveKit (further down).

## A relay for networks that block direct calls

Many mobile networks and office firewalls block direct connections. The call then shows
"Can't connect" and nobody hears each other. A relay (TURN) fixes this. It is only used
when a direct connection fails. Choose one:

**A. Your own relay on the same server (coturn; free, nothing outside your server).** Run
this on the server:

```bash
bash /opt/ea-meet/server/deploy/setup-relay.sh
```

It installs coturn, opens its ports in the server's firewall (3478, and 49160 to 49999 for
UDP), makes a secret, tests that the relay gives out a connection, and only then has EA Meet
use it. Running it again is safe. To stop using it: `setup-relay.sh off`.

If you use a **Vultr firewall group** as well, open the same ports there: 3478 TCP, 3478 UDP
and 49160-49999 UDP. The test runs on the server itself, so it can't see that firewall. The
real proof is a call between a computer on Wi-Fi and a phone on mobile data (Wi-Fi off).

People get a relay password that works for 12 hours. Relayed video uses your server's
traffic allowance: one relayed video call is roughly 1 to 2 GB an hour. Some strict office
firewalls only let web traffic (port 443) out; calls from there still won't connect.

**B. A hosted relay (Turnix; free for 10 GB of relayed traffic a month).** Put its API token
in `/etc/ea-meet/env` as `TURNIX_API_TOKEN=...` and restart the server
(`systemctl restart ea-meet`). The token stays on the server; the app only ever gets a
short-lived password.

`cli.mjs check` says which relay is set, and tries your own one.

## Recording a call

A member presses **Record** in a call, then **Start recording**. Guests have no such button.

- **What is recorded:** the sound of everyone in the call, mixed into one file. Not the cameras,
  not a shared screen. Someone whose microphone is off isn't heard.
- **Everyone is told:** a red line at the top of the call says who is recording, for as long as
  it lasts, for guests and people who join later too. (Someone on a version of EA Meet from
  before recording existed doesn't see the line until they reload.)
- **Where it goes:** when the person stops, or leaves the call, the file is sent to the chat of
  the call as a message, "Recording of the call · 32 min". The members of that chat can play
  it there or on the Files page. On the server it is stored like any other file: in the
  company's own bucket, under `Call recordings/2026-12/2026-12-29/15-40-02_<code>.webm`
  ([FILES.md](FILES.md)).
- **Size:** about 11 MB an hour (24 kbps, Opus; `.m4a` on browsers without WebM). A file can be
  25 MB at most, so a call longer than about two hours is saved in parts, without a gap.
- **It is made on the device of the person who records** (`web/src/lib/callRecorder.ts`), because
  calls don't pass through the server. So that person has to keep EA Meet open until it says
  "The recording is saved". If saving fails, the card offers **Try again** and **Save on this
  device**; closing the page then asks first. If the browser crashes, or a phone puts EA Meet to
  sleep in the background, the part being recorded is lost.
- **Deleting:** like any message with a file, by its author or an admin.
- **Not in LiveKit mode:** the Record button only exists for direct calls.
- **The law:** tell people before you record them. The line on screen does that inside EA Meet;
  a company that records clients should say so in its own terms too.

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
