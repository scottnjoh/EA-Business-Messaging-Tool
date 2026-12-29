import type { RecordedPart } from './callRecorder';
import type { Call, CallApi, CallNote, CallParticipant, ChatApi, Conversation, GuestApi, GuestStatus, GuestVisit, LiveParticipant, MediaSession, MediaState, ScreenShare } from './types';
import { PHONE_SHARE_MESSAGE, canShareSound, isPhoneBrowser, surfaceTitle } from './screenShare';
import { openCamera, type Camera } from './camera';
import { getPrefs } from './prefs';
import { REACTION_MS } from './p2pCalls';

/**
 * Demo calls: no real audio leaves the browser. Other people are simulated:
 * a morning huddle is already live in #product-launch, online people answer
 * when you call them, and someone takes a turn speaking every few seconds.
 * Ended calls and your notes are kept in localStorage, like the rest of the demo.
 */

const KEY = 'parley.demo.calls.v1';
/** People who are "online" in the demo, so they answer calls. */
const ANSWERS = new Set(['u-ao', 'u-dm', 'u-ka']);

interface Saved {
  calls: Call[];
  notes: (CallNote & { authorId: string })[];
  /** Calls you removed from your history. */
  hidden?: string[];
}

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const uid = () => Math.random().toString(36).slice(2, 10);
const part = (userId: string, state: CallParticipant['state'], joinedAt: string | null = null, leftAt: string | null = null, invitedBy: string | null = null): CallParticipant => ({
  userId, state, joinedAt, leftAt, invitedBy,
});

function seedHistory(): Saved {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const at = (h: number, m: number, dayOffset = 0) => new Date(day.getTime() + dayOffset * 864e5 + (h * 60 + m) * 6e4).toISOString();
  return {
    calls: [
      {
        id: 'call-ao', conversationId: 'd-ao', startedBy: 'u-ao', startedAt: at(8, 20), endedAt: at(8, 21),
        participants: [part('u-ao', 'left', at(8, 20), at(8, 21)), part('u-sn', 'missed', null, null, 'u-ao')],
      },
      {
        id: 'call-q1', conversationId: 'g-q1', startedBy: 'u-ao', startedAt: at(11, 0, -1), endedAt: at(11, 32, -1),
        participants: [
          part('u-ao', 'left', at(11, 0, -1), at(11, 32, -1)), part('u-sn', 'left', at(11, 1, -1), at(11, 32, -1)),
          part('u-dm', 'left', at(11, 2, -1), at(11, 30, -1)), part('u-ka', 'left', at(11, 4, -1), at(11, 32, -1)),
          part('u-lf', 'declined', null, null, 'u-ao'),
        ],
      },
      {
        id: 'call-dm', conversationId: 'd-dm', startedBy: 'u-dm', startedAt: at(16, 10, -1), endedAt: at(16, 24, -1),
        participants: [part('u-dm', 'left', at(16, 10, -1), at(16, 24, -1)), part('u-sn', 'left', at(16, 10, -1), at(16, 24, -1), 'u-dm')],
      },
    ],
    notes: [
      {
        id: 'n-q1', callId: 'call-q1', authorId: 'u-sn', body: 'Pricing tiers: Daniel sends the final numbers by Friday. Banner goes with variant B.',
        createdAt: at(11, 12, -1), updatedAt: at(11, 14, -1), sharedMessageId: null,
      },
    ],
  };
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Saved;
  } catch {
    /* fall through to the seed */
  }
  return seedHistory();
}

export interface DemoCallOptions {
  /** Daniel calls you this long after sign-in (once per browser tab). 0 turns it off. */
  incomingAfterMs?: number;
  /** How quickly simulated people answer, join or give up. */
  answerMs?: number;
}

export function createDemoCalls(userId: string, chat: ChatApi, opts: DemoCallOptions = {}): CallApi {
  const answerMs = opts.answerMs ?? 2500;
  const saved = load();
  // The morning huddle from the design: already 12:47 in, five people on it.
  const live: Call[] = [
    {
      id: 'call-huddle', conversationId: 'c-launch', startedBy: 'u-ka', startedAt: iso(767_000), endedAt: null,
      participants: ['u-ka', 'u-ao', 'u-dm', 'u-lf', 'u-pn'].map((u, i) => part(u, 'joined', iso(767_000 - i * 20_000))),
    },
  ];
  /** People simulated as muted in a call (the design shows Daniel and Léa muted). */
  const muted = new Set(['u-dm', 'u-lf']);
  const listeners = new Set<() => void>();
  const timers = new Set<number>();
  const later = (ms: number, fn: () => void) => {
    const t = window.setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
  };

  const persist = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch {
      /* storage full or blocked: history just isn't kept */
    }
  };
  const changed = () => listeners.forEach((l) => l());
  const all = () => [...live, ...saved.calls];
  const find = (id: string) => {
    const c = all().find((x) => x.id === id);
    if (!c) throw new Error('Call not found');
    return c;
  };
  let conversations: Conversation[] = [];
  const refreshConversations = async () => {
    conversations = await chat.listConversations();
    return conversations;
  };
  const conversation = async (id: string) => {
    const c = (conversations.find((x) => x.id === id) ? conversations : await refreshConversations()).find((x) => x.id === id);
    if (!c) throw new Error('Not a member');
    return c;
  };
  const setState = (c: Call, u: string, state: CallParticipant['state'], invitedBy: string | null = null) => {
    const now = new Date().toISOString();
    const p = c.participants.find((x) => x.userId === u);
    if (!p) c.participants.push(part(u, state, state === 'joined' ? now : null, null, invitedBy));
    else {
      p.state = state;
      if (state === 'joined') {
        p.joinedAt ??= now;
        p.leftAt = null;
      }
      if (state === 'left') p.leftAt = now;
      if (state === 'ringing') p.invitedBy = invitedBy;
    }
  };
  /** Ends a call once nobody is left in it, and files it in history. */
  const endIfEmpty = (c: Call) => {
    if (c.endedAt || c.participants.some((p) => p.state === 'joined')) return;
    c.endedAt = new Date().toISOString();
    c.participants.forEach((p) => { if (p.state === 'ringing') p.state = 'missed'; });
    c.guests = c.guests?.filter((g) => g.state === 'in' || g.state === 'removed').map((g) => ({ ...g, state: 'left' }));
    const i = live.indexOf(c);
    if (i >= 0) live.splice(i, 1);
    saved.calls.unshift(c);
    persist();
  };
  /** Simulates someone answering (if they're "online") or not. */
  const simulateRing = (c: Call, u: string) => {
    later(ANSWERS.has(u) ? answerMs : answerMs * 6, () => {
      const p = c.participants.find((x) => x.userId === u);
      if (c.endedAt || p?.state !== 'ringing') return;
      setState(c, u, ANSWERS.has(u) ? 'joined' : 'missed');
      changed();
    });
  };

  // Daniel calls you once, a little after you sign in, so the incoming-call screen can be tried.
  const incomingAfter = opts.incomingAfterMs ?? 0;
  if (incomingAfter > 0 && userId === 'u-sn' && !sessionStorage.getItem('parley.demo.rang')) {
    later(incomingAfter, () => {
      if (live.some((c) => c.participants.some((p) => p.userId === userId && p.state === 'joined'))) return;
      sessionStorage.setItem('parley.demo.rang', '1');
      const c: Call = { id: `call-${uid()}`, conversationId: 'd-dm', startedBy: 'u-dm', startedAt: iso(0), endedAt: null, participants: [part('u-dm', 'joined', iso(0)), part(userId, 'ringing', null, null, 'u-dm')] };
      live.push(c);
      changed();
      // Daniel gives up after 30 seconds.
      later(30_000, () => {
        const me = c.participants.find((p) => p.userId === userId);
        if (me?.state !== 'ringing') return;
        me.state = 'missed';
        setState(c, 'u-dm', 'left');
        endIfEmpty(c);
        changed();
      });
    });
  }

  const api: CallApi = {
    async listCalls() {
      return all()
        .filter((c) => c.participants.some((p) => p.userId === userId) || live.includes(c))
        .filter((c) => !c.endedAt || !(saved.hidden ?? []).includes(c.id))
        .map((c) => structuredClone(c))
        .sort((a, b) => (a.endedAt ? 1 : 0) - (b.endedAt ? 1 : 0) || b.startedAt.localeCompare(a.startedAt));
    },
    async startCall(conversationId) {
      const conv = await conversation(conversationId);
      if (!conv.allowCalls) throw new Error('Calls are turned off here');
      let c = live.find((x) => x.conversationId === conversationId);
      if (!c) {
        c = { id: `call-${uid()}`, conversationId, startedBy: userId, startedAt: new Date().toISOString(), endedAt: null, participants: [] };
        live.push(c);
        if (conv.kind === 'dm') {
          for (const u of conv.memberIds.filter((x) => x !== userId)) {
            setState(c, u, 'ringing', userId);
            simulateRing(c, u);
          }
        } else {
          // A couple of online members hop on, so a new huddle isn't empty.
          const call = c;
          conv.memberIds.filter((u) => u !== userId && ANSWERS.has(u)).slice(0, 2).forEach((u, i) => later(answerMs * (i + 1.2), () => {
            if (!call.endedAt) {
              setState(call, u, 'joined');
              changed();
            }
          }));
        }
      }
      setState(c, userId, 'joined');
      changed();
      return c.id;
    },
    async joinCall(callId) {
      const c = find(callId);
      await conversation(c.conversationId);
      if (c.endedAt) throw new Error('This call has ended');
      setState(c, userId, 'joined');
      changed();
    },
    async leaveCall(callId) {
      const c = find(callId);
      const p = c.participants.find((x) => x.userId === userId);
      if (p?.state === 'joined') setState(c, userId, 'left');
      // In a DM the other person hangs up too; group huddles carry on without you.
      const conv = conversations.find((x) => x.id === c.conversationId);
      if (conv?.kind === 'dm') c.participants.forEach((x) => { if (x.state === 'joined') setState(c, x.userId, 'left'); });
      endIfEmpty(c);
      changed();
    },
    async declineCall(callId) {
      const c = find(callId);
      const p = c.participants.find((x) => x.userId === userId);
      if (p?.state === 'ringing') p.state = 'declined';
      const conv = await conversation(c.conversationId);
      if (conv.kind === 'dm') c.participants.forEach((x) => { if (x.state === 'joined') setState(c, x.userId, 'left'); });
      endIfEmpty(c);
      changed();
    },
    async ring(callId, userIds) {
      const c = find(callId);
      const conv = await conversation(c.conversationId);
      if (c.participants.find((x) => x.userId === userId)?.state !== 'joined') throw new Error('Join the call first');
      for (const u of userIds.filter((x) => conv.memberIds.includes(x))) {
        const p = c.participants.find((x) => x.userId === u);
        if (p && (p.state === 'joined' || p.state === 'ringing')) continue;
        setState(c, u, 'ringing', userId);
        simulateRing(c, u);
      }
      changed();
    },
    async heartbeat() {},
    async listNotes(callId) {
      return saved.notes.filter((n) => n.callId === callId && n.authorId === userId).map(({ authorId: _a, ...n }) => n);
    },
    async saveNote(callId, noteId, body) {
      find(callId);
      if (body.length > 4000) throw new Error('Notes can be up to 4000 characters');
      const now = new Date().toISOString();
      let n = noteId ? saved.notes.find((x) => x.id === noteId && x.authorId === userId) : undefined;
      if (noteId && !n) throw new Error('Note not found');
      if (n) {
        n.body = body;
        n.updatedAt = now;
      } else {
        n = { id: `n-${uid()}`, callId, authorId: userId, body, createdAt: now, updatedAt: now, sharedMessageId: null };
        saved.notes.push(n);
      }
      persist();
      const { authorId: _a, ...out } = n;
      return { ...out };
    },
    // In the demo, "Grace" opens your link a few seconds after you make it.
    async guestLink(t) {
      if ('callId' in t) {
        const c = find(t.callId);
        if (c.endedAt || c.participants.find((p) => p.userId === userId)?.state !== 'joined') throw new Error('Join the call first');
        if (!c.guests?.length) {
          later(answerMs * 1.6, () => {
            if (c.endedAt || c.guests?.length) return;
            c.guests = [{ id: `guest-${uid()}`, name: 'Grace Mbarga', state: 'waiting' }];
            changed();
          });
        }
      }
      return 'demo';
    },
    async stopGuestLink() {},
    async answerGuest(id, letIn) {
      const g = live.flatMap((c) => c.guests ?? []).find((x) => x.id === id);
      if (g?.state === 'waiting') g.state = letIn ? 'in' : 'refused';
      changed();
    },
    async removeGuest(id) {
      const g = live.flatMap((c) => c.guests ?? []).find((x) => x.id === id);
      if (g?.state === 'in') g.state = 'removed';
      changed();
    },
    async hideCalls(ids) {
      const ended = new Set(all().filter((c) => c.endedAt).map((c) => c.id));
      saved.hidden = [...new Set([...(saved.hidden ?? []), ...ids.filter((id) => ended.has(id))])];
      persist();
      changed();
    },
    async clearCallHistory() {
      await api.hideCalls(all().filter((c) => c.endedAt).map((c) => c.id));
    },
    async deleteNote(noteId) {
      saved.notes = saved.notes.filter((n) => !(n.id === noteId && n.authorId === userId));
      persist();
    },
    async shareNote(noteId) {
      const n = saved.notes.find((x) => x.id === noteId && x.authorId === userId);
      if (!n) throw new Error('Note not found');
      if (!n.body.trim()) throw new Error('The note is empty');
      const c = find(n.callId);
      const m = await chat.sendMessage(c.conversationId, `📝 **Call note**\n${n.body}`.slice(0, 4000));
      n.sharedMessageId = m.id;
      persist();
      return m.id;
    },
    async connect(callId) {
      return demoMedia(find(callId), userId, muted, listeners);
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
        if (!listeners.size) timers.forEach((t) => window.clearTimeout(t));
      };
    },
  };
  return api;
}

/** The guest's side of the demo: Amara invites you, and lets you in after a few seconds. */
export function createDemoGuests(letInMs = 2500): GuestApi {
  return {
    async look(token) {
      if (token !== 'demo') throw new Error('This link doesn’t work any more. Ask the person who sent it for a new one.');
      return { workspace: 'Acme Advisory', inviter: 'Amara Okafor', meeting: null, live: true };
    },
    async ask(_token, name) {
      const id = `guest-${uid()}`;
      const call: Call = { id: 'call-guest', conversationId: '', startedBy: 'u-ao', startedAt: iso(180_000), endedAt: null, participants: [part('u-ao', 'joined'), part('u-ka', 'joined'), part(id, 'joined')] };
      const listeners = new Set<() => void>();
      let state: GuestStatus['state'] = 'waiting';
      window.setTimeout(() => {
        if (state === 'waiting') state = 'in';
        listeners.forEach((l) => l());
      }, letInMs);
      const visit: GuestVisit = {
        id, name,
        status: async () => ({
          state, startedAt: call.startedAt, allowScreenShare: true,
          people: state === 'in' ? [{ id: 'u-ao', fullName: 'Amara Okafor', color: 1, avatarUrl: null }, { id: 'u-ka', fullName: 'Kofi Asante', color: 2, avatarUrl: null }, { id, fullName: name, color: 5, avatarUrl: null, guest: true }] : [],
        }),
        async reportProblem() {},
        onChange(cb) {
          listeners.add(cb);
          return () => void listeners.delete(cb);
        },
        connect: () => demoMedia(call, id, new Set(), new Set()),
        async leave() { state = 'left'; },
      };
      return visit;
    },
    resume: () => null,
  };
}

/** Simulated audio: others take turns speaking; your own speaking ring uses your real microphone level when allowed. */
async function demoMedia(call: Call, userId: string, mutedOthers: Set<string>, callListeners: Set<() => void>): Promise<MediaSession> {
  const subs = new Set<(s: MediaState) => void>();
  let myMuted = false;
  let speaker = true;
  let speakingOther: string | null = null;
  let meSpeaking = false;
  let micError: string | null = null;
  let stopMic = () => {};
  /** Your real screen share (shown only to you in the demo). */
  let mine: ScreenShare | null = null;
  let mySound = false;
  /** The simulated presenter in the morning huddle. */
  let theirs: ScreenShare | null = null;
  /** Your real camera (shown only to you in the demo). */
  let camera: Camera | null = null;
  let myCam: MediaStream | null = null;
  let myHand = 0;
  let myReaction: string | null = null;
  let reactionTimer = 0;
  /** The preview records nothing: it hands over an empty file, to show what happens next. */
  let myRec: { since: number; deliver: (p: RecordedPart) => void } | null = null;
  const endRec = () => {
    const r = myRec;
    if (!r) return;
    myRec = null;
    r.deliver({ blob: new Blob(['EA Meet preview: no sound is recorded here.'], { type: 'audio/webm' }), since: r.since, seconds: Math.max(1, Math.round((Date.now() - r.since) / 1000)), part: 1, last: true });
  };

  const state = (): MediaState => ({
    quality: 'excellent',
    recording: myRec ? { since: myRec.since } : null,
    canRecord: true,
    micError,
    screen: mine ?? theirs,
    screenSound: canShareSound() ? mySound : undefined,
    cameraOn: !!myCam,
    participants: call.participants
      .filter((p) => p.state === 'joined')
      .map((p): LiveParticipant => {
        const isMe = p.userId === userId;
        const mutedNow = isMe ? myMuted : mutedOthers.has(p.userId);
        return { userId: p.userId, muted: mutedNow, video: isMe ? myCam : null, hand: isMe ? myHand || null : null, reaction: isMe ? myReaction : null, recording: isMe && !!myRec, speaking: isMe ? meSpeaking && !myMuted : speaker && speakingOther === p.userId && !mutedNow };
      })
      .concat((call.guests ?? []).filter((g) => g.state === 'in').map((g) => ({ userId: g.id, muted: false, speaking: false }))),
  });
  const publish = () => {
    const s = state();
    subs.forEach((f) => f(s));
  };
  const onCall = () => publish();
  callListeners.add(onCall);

  // In the morning huddle, Amara shares the launch dashboard a few seconds after you join (as in the design).
  const presentTimer = call.id === 'call-huddle'
    ? window.setTimeout(() => {
      if (call.participants.some((p) => p.userId === 'u-ao' && p.state === 'joined')) {
        theirs = { userId: 'u-ao', stream: null, title: 'Launch Dashboard' };
        publish();
      }
    }, 5000)
    : 0;

  // Someone else speaks every few seconds.
  const tick = window.setInterval(() => {
    const talkers = call.participants.filter((p) => p.state === 'joined' && p.userId !== userId && !mutedOthers.has(p.userId));
    speakingOther = talkers.length && Math.random() < 0.8 ? talkers[Math.floor(Math.random() * talkers.length)].userId : null;
    publish();
  }, 2600);

  // Your microphone, only to light up your own speaking ring. Nothing is recorded or sent.
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
    const micId = getPrefs().micId;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: { ideal: micId } } : true });
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    const poll = window.setInterval(() => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      const now = peak > 12;
      if (now !== meSpeaking) {
        meSpeaking = now;
        publish();
      }
    }, 150);
    stopMic = () => {
      window.clearInterval(poll);
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    };
  } catch {
    micError = 'Your microphone isn’t available, so others can’t hear you. Check your browser’s microphone permission.';
  }

  return {
    state,
    onChange(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async setMuted(m) {
      myMuted = m;
      publish();
    },
    setSpeaker(on) {
      speaker = on;
      publish();
    },
    setHand(up) {
      myHand = up ? myHand || Date.now() : 0;
      publish();
    },
    startRecording(deliver) {
      myRec ??= { since: Date.now(), deliver };
      publish();
    },
    async stopRecording() {
      endRec();
      publish();
    },
    react(emoji) {
      window.clearTimeout(reactionTimer);
      myReaction = emoji;
      reactionTimer = window.setTimeout(() => { myReaction = null; publish(); }, REACTION_MS);
      publish();
    },
    async startScreenShare() {
      if (isPhoneBrowser()) throw new Error(PHONE_SHARE_MESSAGE);
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('This browser can’t share screens. Try Chrome, Edge or Firefox on a computer.');
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      // Sharing pauses the simulated presenter, as only one person presents at a time.
      theirs = null;
      mySound = false;
      mine = { userId, stream, title: surfaceTitle(track) };
      track.addEventListener('ended', () => {
        mine = null;
        publish();
      });
      publish();
    },
    async setShareSound(on) {
      mySound = on;
      publish();
    },
    async stopScreenShare() {
      mine?.stream?.getTracks().forEach((t) => t.stop());
      mine = null;
      publish();
    },
    async setCamera(on) {
      camera?.stop();
      camera = null;
      if (on) {
        const camId = getPrefs().camId;
        camera = await openCamera(camId ? { deviceId: { ideal: camId } } : { facingMode: 'user', width: 960, height: 540 });
      }
      myCam = camera ? new MediaStream([camera.track]) : null;
      publish();
    },
    async setBlur(on) {
      if (!camera) return;
      await camera.setBlur(on);
      myCam = new MediaStream([camera.track]);
      publish();
    },
    disconnect() {
      endRec();
      camera?.stop();
      mine?.stream?.getTracks().forEach((t) => t.stop());
      window.clearTimeout(presentTimer);
      window.clearTimeout(reactionTimer);
      window.clearInterval(tick);
      callListeners.delete(onCall);
      stopMic();
      subs.clear();
    },
  };
}
