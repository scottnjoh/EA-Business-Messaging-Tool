/** Shared domain types for EA Meet. */

import type { RecordedPart } from './callRecorder';

export type PresenceStatus = 'online' | 'away' | 'offline';

/** A workspace member's public profile (mirrors the `profiles` table). */
export interface Profile {
  id: string;
  email: string;
  fullName: string;
  title: string | null;
  department: string | null;
  avatarUrl: string | null;
  /** Index into AVATAR_COLORS, so every person keeps the same colour. */
  color: number;
  statusText: string | null;
  /** Role in the workspace you're looking at (from listProfiles(workspaceId)). */
  role: 'member' | 'admin';
  /** The owner may create workspaces (the first account; profiles.role = 'admin'). */
  owner?: boolean;
}

/** A workspace you belong to (module 8). */
export interface Workspace {
  id: string;
  name: string;
  logoUrl: string | null;
  /** Your role in it. */
  myRole: 'member' | 'admin';
  /** The company it belongs to: how its plan is doing. */
  company?: { house: boolean; state: CompanyState; trialEndsAt: string | null; storageGb: number | null };
}

/** trial and active: everything works. ended: no new people or files. suspended: read only. */
export type CompanyState = 'active' | 'trial' | 'ended' | 'suspended';

/** What companies pay for. */
export interface Plan {
  id: string;
  name: string;
  summary: string;
  /** The price of one month when 1, 3, 6 or 12 months are paid at once; per person when minPeople is set. Null = not decided yet ("ask us"). */
  prices: Record<number, number> | null;
  /** At least this many people are paid for. Null = one price for the whole company (the fixed sizes from before). */
  minPeople?: number | null;
  maxPeople: number | null;
  storageGb: number;
  /** A place on the shared server, or a server of their own (by agreement). */
  server?: 'shared' | 'own';
  listed?: boolean;
}

/** What the public website shows. */
export interface SiteInfo {
  signupOpen: boolean;
  trialDays: number;
  /** A free trial is smaller than the plan: at most this many people and GB. */
  trialPeople: number;
  trialGb: number;
  currency: string;
  contactEmail: string;
  /** Paying clients have no storage limit (docs/FILES.md). Never claimed before it is true. */
  unlimitedFiles?: boolean;
  /** Percent added to the prices on invoices; 0 = none. */
  vatRate?: number;
  plans: Plan[];
}

/** Who sells, as printed on invoices, and where to pay. */
export interface Seller {
  name?: string;
  address?: string;
  rccm?: string;
  niu?: string;
  phone?: string;
  email?: string;
  mtn?: string;
  mtnName?: string;
  orange?: string;
  orangeName?: string;
  bank?: string;
}
/** Who buys, as printed on invoices. */
export interface Billing { name?: string; address?: string; niu?: string; rccm?: string; country?: string }

export interface Order {
  id: string;
  number: string;
  plan: string;
  people: number;
  months: number;
  unitPrice: number;
  currency: string;
  /** Without VAT. */
  amount: number;
  vatRate?: number;
  vat?: number;
  /** What there is to pay. */
  total?: number;
  /** Set = the order is a pro forma invoice, and a final one once it is paid. */
  seller?: Seller | null;
  buyer?: Billing | null;
  invoiceNumber?: string | null;
  /** What the client says it paid with. Nothing is active because of it. */
  clientReference?: string | null;
  clientPaidFrom?: string | null;
  clientSaidAt?: string | null;
  status: 'open' | 'paid' | 'cancelled';
  reference: string | null;
  createdAt: string;
  paidAt: string | null;
  paidUntil: string | null;
}

/** "Company and billing", for a company's admins. */
export interface CompanyOverview {
  id: string;
  name: string;
  /** The company that runs EA Meet itself: no plan, limits or bills. */
  house: boolean;
  state: CompanyState;
  planId: string | null;
  trialEndsAt: string | null;
  paidUntil: string | null;
  people: number;
  peopleLimit: number | null;
  storageUsed: number;
  storageGb: number | null;
  /** Colleagues with this email domain may join by themselves; null = off. */
  domain: string | null;
  /** Your own email domain, if it can be used for that (never gmail.com and the like). */
  myDomain: string | null;
  paymentInstructions: string;
  contactEmail: string;
  billing?: Billing;
  vatRate?: number;
  /** Orders are invoices: the seller's details are filled in. */
  invoicing?: boolean;
  orders: Order[];
}

export interface PlatformSettings {
  signupOpen: boolean;
  trialDays: number;
  /** A free trial is smaller than the plan: at most this many people and GB. */
  trialPeople: number;
  trialGb: number;
  currency: string;
  paymentInstructions: string;
  contactEmail: string;
  /** How many people and GB the shared server has room for. */
  serverPeople?: number;
  serverGb?: number;
  seller?: Seller;
  vatRate?: number;
}

/** What the platform owner sees of each company: numbers and orders, never messages. */
export interface PlatformCompany {
  id: string;
  name: string;
  country: string | null;
  size: string | null;
  house: boolean;
  state: CompanyState;
  plan: string | null;
  people: number;
  peopleLimit: number | null;
  storageUsed: number;
  trialEndsAt: string | null;
  paidUntil: string | null;
  createdAt: string;
  contact: string | null;
  orders: Order[];
}

export interface PlatformOverview {
  settings: PlatformSettings;
  plans: Plan[];
  companies: PlatformCompany[];
}

/** Companies: registering, joining, paying, and the platform owner's page. */
export interface CompaniesApi {
  site(): Promise<SiteInfo>;
  /** Registering starts with proving the email address is yours. */
  sendSignUpCode(email: string): Promise<void>;
  /** Signs you in, making the account if it's new (then you choose a password). */
  verifySignUpCode(email: string, code: string): Promise<void>;
  /** Returns the new company's first workspace. */
  create(c: { name: string; country: string; size: string; plan: string }): Promise<string>;
  /** Companies that let people with your email domain join by themselves. */
  joinable(): Promise<{ id: string; name: string }[]>;
  join(companyId: string): Promise<string>;
  lookInvite(token: string): Promise<{ workspace: string; inviter: string | null }>;
  acceptInvite(token: string): Promise<string>;
  overview(workspaceId: string): Promise<CompanyOverview>;
  setDomainJoin(workspaceId: string, allow: boolean): Promise<void>;
  order(workspaceId: string, o: { plan: string; people?: number; months: number; billing?: Billing }): Promise<Order>;
  /** "I have paid": tells the owner the reference of the payment. */
  reportPayment(workspaceId: string, orderId: string, reference: string, paidFrom: string): Promise<Order>;
  cancelOrder(workspaceId: string, orderId: string): Promise<void>;
  platform(): Promise<PlatformOverview>;
  savePlan(plan: Plan): Promise<void>;
  saveSettings(s: PlatformSettings): Promise<void>;
  companyAction(companyId: string, action: 'pause' | 'resume'): Promise<void>;
  markPaid(orderId: string, reference: string): Promise<void>;
}

/** The fields a person may change on their own profile. */
export type ProfileUpdate = Partial<Pick<Profile, 'fullName' | 'title' | 'department' | 'statusText' | 'color' | 'avatarUrl'>>;

export interface Session {
  userId: string;
  email: string;
  /** Invited and hasn't chosen a password yet: the app shows "Join your team" until they do. */
  needsPassword?: boolean;
}

/** Map of userId -> live presence status. People missing from the map are offline. */
export type PresenceMap = Record<string, PresenceStatus>;

/**
 * Everything the UI needs from a backend. Two implementations exist:
 * - serverBackend: the real one (the EA Meet server in the server/ folder)
 * - demoBackend: runs fully in the browser with the design's demo people,
 *   used when no server address is configured (e.g. a preview link).
 */
/** Two-step sign-in: a code from an authenticator app after the password or emailed link. */
export interface TwoStepApi {
  /** Someone signed in with the first step and still has to give the code. */
  waiting(): boolean;
  onWaiting(cb: (on: boolean) => void): () => void;
  /** Finishes that sign-in with a 6-digit code or a recovery code. */
  finish(code: string): Promise<void>;
  /** Back to the start of signing in. */
  cancel(): void;
  status(): Promise<{ on: boolean; codesLeft: number }>;
  /** The key for the authenticator app, typed or as a QR code. Not on until `turnOn`. */
  start(password: string): Promise<{ secret: string; uri: string }>;
  /** Returns the recovery codes, which are shown only this once. */
  turnOn(code: string): Promise<string[]>;
  turnOff(code: string): Promise<void>;
}

/** Where to send this phone's alerts (lib/phoneAlerts.ts). */
export interface AlertsApi {
  /** The server's public key, which the phone's browser asks for. */
  key(): Promise<string>;
  on(sub: { endpoint: string; keys: { p256dh: string; auth: string }; level: 'all' | 'mentions' | 'none' }): Promise<void>;
  off(): Promise<void>;
}

export type ProblemTopic = 'call' | 'sound' | 'video' | 'messages' | 'files' | 'alerts' | 'signin' | 'other';
/** "Report a problem": what someone tells the people who run EA Meet. */
export interface ProblemReport {
  topic: ProblemTopic;
  words: string;
  /** Technical details, only if the person left them in. */
  details: string;
}

export interface Backend {
  readonly mode: 'server' | 'demo';
  readonly twoStep: TwoStepApi;
  readonly alerts: AlertsApi;
  readonly companies: CompaniesApi;
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  signIn(email: string, password: string, remember: boolean): Promise<void>;
  signOut(): Promise<void>;
  /**
   * Emails a one-time sign-in link (and code) to an existing account. Never creates accounts,
   * and resolves the same way whether or not the email has one.
   */
  sendSignInLink(email: string, remember: boolean): Promise<void>;
  /** Signs in with the 6-digit code from that email (used by the desktop app). */
  verifySignInCode(email: string, code: string): Promise<void>;
  /** Emails a password-reset link. Always resolves, so it never reveals whether an email exists. */
  requestPasswordReset(email: string): Promise<void>;
  /**
   * Opens an invite or reset link that carries a token_hash. It's only used when the
   * person presses the button, so email link scanners can't use the link up first.
   */
  openEmailLink(tokenHash: string, type: 'invite' | 'recovery'): Promise<void>;
  /**
   * Sets a new password for the signed-in user and signs their other devices out. `current` is
   * needed except after a reset, invite or sign-in link.
   */
  setPassword(password: string, current?: string): Promise<void>;
  /** The people in a workspace, with their role there. Includes you. */
  listProfiles(workspaceId: string): Promise<Profile[]>;
  /** Your own profile, whatever workspace you're in (or none). */
  myProfile(userId: string): Promise<Profile | null>;
  /** Sends a problem to the people who run EA Meet. */
  reportProblem(r: ProblemReport, workspaceId?: string): Promise<void>;
  // ---- Workspaces (module 8) ----
  listWorkspaces(): Promise<Workspace[]>;
  /** Owner only. Returns the new workspace (you are its admin; it starts with #general). */
  createWorkspace(name: string, besideWorkspaceId?: string): Promise<Workspace>;
  /** Workspace admins: rename, or set the logo ('' removes it). */
  updateWorkspace(workspaceId: string, patch: { name?: string; logoUrl?: string }): Promise<void>;
  /** Workspace admins: upload a logo image; returns its public URL. */
  uploadWorkspaceLogo(workspaceId: string, file: File): Promise<string>;
  /** Workspace admins: remove someone from the workspace. */
  removeFromWorkspace(workspaceId: string, userId: string): Promise<void>;
  updateMyProfile(userId: string, patch: ProfileUpdate): Promise<Profile>;
  uploadAvatar(userId: string, file: File): Promise<string>;
  /**
   * Joins the workspace presence channel as `userId` with `status`.
   * Returns controls to change your status and to leave.
   */
  joinPresence(userId: string, status: PresenceStatus, onChange: (m: PresenceMap) => void): {
    setStatus(s: PresenceStatus): void;
    leave(): void;
  };
  /** Chat for the signed-in user. Only valid while signed in. */
  chat(userId: string, workspaceId: string): ChatApi;
  /** Audio calls for the signed-in user (module 5). */
  calls(userId: string): CallApi;
  readonly guests: GuestApi;
  /** Scheduled meetings for the signed-in user. */
  meetings(userId: string): MeetingApi;
  /** Messages you wrote to be sent later, and messages you saved, in all your workspaces. */
  later(userId: string): LaterApi;
  /** Signs you out on every device and browser, not just this one. */
  signOutEverywhere(): Promise<void>;
  /** Workspace admins: make someone an admin or a member. The last admin can't step down. */
  setWorkspaceRole(workspaceId: string, userId: string, role: Profile['role']): Promise<void>;
  /**
   * Workspace admins: add someone by email. Colleagues already in the company are added
   * straight away ('added'). Anyone else is emailed an invitation ('invited'): to set a
   * password, or, if they use EA Meet with another company, to say whether they want to join.
   */
  invite(workspaceId: string, email: string): Promise<'added' | 'invited'>;
}

// ---------------------------------------------------------------- Chat (module 2)

export type MemberRole = 'member' | 'admin';
export type PostingPolicy = 'everyone' | 'admins';

export interface Conversation {
  id: string;
  /** The workspace it belongs to (module 8). */
  workspaceId: string;
  /** channel: workspace-wide, made by admins. group: made by anyone. dm: two people. */
  kind: 'channel' | 'group' | 'dm';
  /** Channel name without "#", or the group's name. Empty for DMs (the UI shows the other person's name). */
  name: string;
  topic: string | null;
  isPrivate: boolean;
  memberIds: string[];
  /** userId -> ISO time they last read this conversation (read receipts, unread counts). */
  lastReadAt: Record<string, string>;
  pinnedMessageId: string | null;
  /** userId -> role in this conversation. */
  roles: Record<string, MemberRole>;
  /** userIds who muted notifications here. */
  mutedBy: string[];
  allowCalls: boolean;
  allowScreenShare: boolean;
  allowFiles: boolean;
  posting: PostingPolicy;
}

/** A public channel or group shown in Browse, with its member count. */
export interface PublicConversation {
  conversation: Conversation;
  memberCount: number;
}

export interface NewGroup {
  name: string;
  description?: string;
  isPrivate: boolean;
  memberIds: string[];
  allowCalls: boolean;
  allowScreenShare: boolean;
  allowFiles: boolean;
}

export type ConversationSettings = Partial<Pick<Conversation, 'name' | 'topic' | 'isPrivate' | 'allowCalls' | 'allowScreenShare' | 'allowFiles' | 'posting'>>;

export interface Message {
  id: string;
  conversationId: string;
  authorId: string;
  /** Set for thread replies: the id of the message replied to. */
  parentId: string | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  /** emoji -> userIds who reacted with it. */
  reactions: Record<string, string[]>;
  /** Files attached to the message (module 4). */
  files: FileMeta[];
}

/** A shared file. The bytes live in storage; links to them are short-lived. */
export interface FileMeta {
  id: string;
  conversationId: string;
  messageId: string | null;
  uploaderId: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
}

export interface SearchHit {
  message: Message;
  conversationId: string;
}

export type ChatEvent =
  | { type: 'message'; message: Message } // new or changed (edit, delete, reaction)
  | { type: 'read'; conversationId: string; userId: string; at: string }
  | { type: 'conversation'; conversation: Conversation }
  | { type: 'typing'; conversationId: string; userId: string }
  | { type: 'removed'; conversationId: string }; // you left or were removed

/** Chat operations. Every call is checked server-side: you only see and write conversations you belong to. */
export interface ChatApi {
  listConversations(): Promise<Conversation[]>;
  /** Finds or creates the 1:1 conversation with another person. */
  openDm(otherUserId: string): Promise<Conversation>;
  listMessages(conversationId: string): Promise<Message[]>;
  /** Text and/or files you uploaded with uploadFile() (up to 10). */
  sendMessage(conversationId: string, body: string, parentId?: string | null, fileIds?: string[]): Promise<Message>;
  /** Upload a file to a conversation; it's attached when you send a message with its id. */
  uploadFile(conversationId: string, file: File, onProgress?: (fraction: number) => void): Promise<FileMeta>;
  /** A short-lived link to the file. inline: open in the app (images and PDFs only), otherwise download. */
  fileUrl(fileId: string, inline: boolean): Promise<string>;
  /** Every shared file you can see, newest first. */
  listFiles(): Promise<FileMeta[]>;
  /** Bytes used by all shared files in the workspace. */
  storageUsed(): Promise<number>;
  editMessage(messageId: string, body: string): Promise<void>;
  /** Your own messages; admins of a group or channel can delete anyone's there. */
  deleteMessage(messageId: string): Promise<void>;
  /** Whoever shared it, or an admin of its group or channel. Returns the message it was on. */
  deleteFile(fileId: string): Promise<Message | null>;
  toggleReaction(messageId: string, emoji: string): Promise<void>;
  markRead(conversationId: string): Promise<void>;
  sendTyping(conversationId: string): void;
  search(query: string): Promise<SearchHit[]>;
  // ---- Groups (module 3) ----
  createGroup(g: NewGroup): Promise<Conversation>;
  /** Workspace admins only. */
  createChannel(name: string, isPrivate: boolean, description?: string): Promise<Conversation>;
  /** Public channels and groups you haven't joined. */
  browse(): Promise<PublicConversation[]>;
  join(conversationId: string): Promise<Conversation>;
  leave(conversationId: string): Promise<void>;
  addMembers(conversationId: string, userIds: string[]): Promise<void>;
  removeMember(conversationId: string, userId: string): Promise<void>;
  setRole(conversationId: string, userId: string, role: MemberRole): Promise<void>;
  updateConversation(conversationId: string, s: ConversationSettings): Promise<void>;
  setMuted(conversationId: string, muted: boolean): Promise<void>;
  /** Live updates for every conversation you belong to. Returns an unsubscribe function. */
  subscribe(onEvent: (e: ChatEvent) => void): () => void;
}

// ---------------------------------------------------------------- Calls (module 5)

/** ringing: being called. joined: in the call. left: was in it. declined / missed: never joined. */
export type CallState = 'ringing' | 'joined' | 'left' | 'declined' | 'missed';

export interface CallParticipant {
  userId: string;
  state: CallState;
  invitedBy: string | null;
  joinedAt: string | null;
  leftAt: string | null;
}

/** A call in a conversation. Live while endedAt is null. */
export interface Call {
  id: string;
  conversationId: string;
  startedBy: string;
  startedAt: string;
  endedAt: string | null;
  participants: CallParticipant[];
  /** People who came in by link, without an account: waiting or in the call; in history, those who were in it. */
  guests?: CallGuest[];
}

export interface CallGuest {
  id: string;
  /** The name they typed. Anyone can type any name, so it is always shown with "Guest". */
  name: string;
  state: 'waiting' | 'in' | 'left' | 'refused' | 'removed';
}

/** What a guest link belongs to. */
export type GuestTarget = { callId: string } | { meetingId: string };

/** What someone without an account sees when they open a guest link. */
export interface GuestLook {
  workspace: string;
  inviter: string;
  /** The meeting, for a meeting's link. */
  meeting: { title: string; startsAt: string; durationMin: number } | null;
  /** The call is on, so they can ask to join. */
  live: boolean;
}

export interface GuestStatus {
  state: CallGuest['state'] | 'ended';
  startedAt: string | null;
  allowScreenShare: boolean;
  /** Who is in the call. Empty until let in. */
  people: CallPerson[];
}

/** Someone in a call, as shown on their tile. */
export type CallPerson = Pick<Profile, 'id' | 'fullName' | 'color' | 'avatarUrl'> & { guest?: boolean };

/** A guest's place in one call, from asking to join until leaving. */
export interface GuestVisit {
  id: string;
  name: string;
  status(): Promise<GuestStatus>;
  /** Something about the call changed: ask for the status again. Returns an unsubscribe function. */
  onChange(cb: () => void): () => void;
  /** Connects to the call, once let in. */
  connect(): Promise<MediaSession>;
  leave(): Promise<void>;
  reportProblem(r: ProblemReport): Promise<void>;
}

/** Joining a call by link, without an account. */
export interface GuestApi {
  look(token: string): Promise<GuestLook>;
  ask(token: string, name: string): Promise<GuestVisit>;
  /** The visit this browser tab was in before the page was reloaded, if any. */
  resume(token: string): GuestVisit | null;
}

/** A note taken during a call. Private to you unless shared to the call chat. */
export interface CallNote {
  id: string;
  callId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  /** Set once the note has been shared to the call chat. */
  sharedMessageId: string | null;
}

export type ConnectionQuality = 'connecting' | 'excellent' | 'good' | 'poor' | 'lost';

/** Someone connected to the call's audio. */
export interface LiveParticipant {
  userId: string;
  speaking: boolean;
  muted: boolean;
  /** Their camera, while it's on (video calls). */
  video?: MediaStream | null;
  /** When they raised their hand (ms), while it is up: the earliest hand goes first. */
  hand?: number | null;
  /** The reaction they just sent; it disappears after a few seconds. */
  reaction?: string | null;
  /** Direct calls: whether your connection to them is up yet. */
  link?: 'connecting' | 'connected' | 'failed';
  /** Their phone has another app in front, and has turned EA Meet's microphone off (iPhones). */
  away?: boolean;
  /** Their camera is on, but the line is too slow to show it for now. */
  videoPaused?: boolean;
  /** They are recording the call's sound. */
  recording?: boolean;
}

/** A shared screen (module 6). One person presents at a time. */
export interface ScreenShare {
  userId: string;
  /** The video. Null for the demo's simulated presenter, which shows a sample dashboard. */
  stream: MediaStream | null;
  /** What is being shared, when the browser says ("Launch Dashboard"), else empty. */
  title: string;
}

/** What the audio connection knows right now. */
export interface MediaState {
  participants: LiveParticipant[];
  quality: ConnectionQuality;
  /** The screen being shown: yours while you share, otherwise the latest presenter's. */
  screen: ScreenShare | null;
  /** Set when your microphone could not be used (no permission, no device). */
  micError: string | null;
  /** Others hear what your computer plays while you share your screen. Undefined where the browser can't do that. */
  screenSound?: boolean;
  /** Your camera is on. */
  cameraOn?: boolean;
  /** A camera is paused so that the sound stays clear on a slow line. */
  videoPaused?: boolean;
  /** Set when you can't connect to someone in the call (usually a network that blocks direct calls). */
  linkError?: string | null;
  /** The browser blocked the call's sound until you tap or click the page. */
  soundBlocked?: boolean;
  /** You are recording this call's sound, since when (ms). */
  recording?: { since: number } | null;
  /** This device can record a call. */
  canRecord?: boolean;
}

/** The live audio of one call (LiveKit for real, simulated in the demo). */
export interface MediaSession {
  state(): MediaState;
  onChange(cb: (s: MediaState) => void): () => void;
  setMuted(muted: boolean): Promise<void>;
  /** Speaker off silences everyone else for you. */
  setSpeaker(on: boolean): void;
  /** Asks the browser which screen, window or tab to share, then shares it. */
  startScreenShare(): Promise<void>;
  stopScreenShare(): Promise<void>;
  /** While you share: sends the computer's sound too, or stops sending it. Off when you start sharing. */
  setShareSound?(on: boolean): Promise<void>;
  /** Turns your camera on or off (asks the browser the first time). */
  setCamera(on: boolean): Promise<void>;
  /** Your camera is on: blurs its background, or stops blurring it. */
  setBlur?(on: boolean): Promise<void>;
  /** Your hand up or down, for everyone in the call to see. */
  setHand?(up: boolean): void;
  /** Shows an emoji on your tile for a few seconds. */
  react?(emoji: string): void;
  /** Records the call's sound on this device and tells everyone. Each finished part is handed to `deliver`, also after you left. */
  startRecording?(deliver: (p: RecordedPart) => void): void;
  stopRecording?(): Promise<void>;
  disconnect(): void;
  /** Technical details for troubleshooting a call that won't connect (direct calls only). */
  details?(): string;
}

/** Call operations. Every call is checked server-side: only members of the conversation take part. */
export interface CallApi {
  /** Live calls and recent history (newest first) in your conversations. */
  listCalls(): Promise<Call[]>;
  /** Starts a call in a conversation, or joins the one already live there. Returns its id. */
  startCall(conversationId: string): Promise<string>;
  joinCall(callId: string): Promise<void>;
  leaveCall(callId: string): Promise<void>;
  declineCall(callId: string): Promise<void>;
  /** "Add people": ring members of the conversation. */
  ring(callId: string, userIds: string[]): Promise<void>;
  /** Tells the server you're still in the call. */
  heartbeat(callId: string): Promise<void>;
  /** Removes finished calls from your own history (others keep theirs). */
  hideCalls(callIds: string[]): Promise<void>;
  /** Removes every finished call from your own history. */
  clearCallHistory(): Promise<void>;
  listNotes(callId: string): Promise<CallNote[]>;
  /** Creates (noteId null) or updates a note. */
  saveNote(callId: string, noteId: string | null, body: string): Promise<CallNote>;
  deleteNote(noteId: string): Promise<void>;
  /** Posts the note in the call's conversation. Returns the message id. */
  shareNote(noteId: string): Promise<string>;
  /** The link that lets people without an account ask to join. The same one until it is stopped. */
  guestLink(target: GuestTarget): Promise<string>;
  stopGuestLink(target: GuestTarget): Promise<void>;
  answerGuest(guestId: string, letIn: boolean): Promise<void>;
  removeGuest(guestId: string): Promise<void>;
  /** Connects to the call's audio. */
  connect(callId: string): Promise<MediaSession>;
  /** Something about calls changed: reload. Returns an unsubscribe function. */
  subscribe(onChange: () => void): () => void;
}

// ---------------------------------------------------------------- Meetings

/** A planned call in a conversation. Joining it starts or joins that conversation's call. */
export interface Meeting {
  id: string;
  conversationId: string;
  title: string;
  agenda: string;
  startsAt: string;
  durationMin: number;
  createdBy: string;
  cancelledAt: string | null;
  /** The same for every date of a repeating meeting; null when it happens once. */
  seriesId: string | null;
}

export interface NewMeeting {
  conversationId: string;
  title: string;
  agenda: string;
  startsAt: string;
  durationMin: number;
  /** A repeating meeting: every date, the first included, and how to say it ("Every week"). */
  repeat?: { starts: string[]; label: string };
}

/** Meeting operations. Only members of the conversation see or schedule its meetings. */
export interface MeetingApi {
  /** Meetings in your conversations, cancelled ones included, by start time. */
  list(): Promise<Meeting[]>;
  schedule(m: NewMeeting): Promise<string>;
  /** Organiser or conversation admin only. */
  update(id: string, m: Omit<NewMeeting, 'conversationId' | 'repeat'>): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Cancels this date and every later one of its series. */
  cancelSeries(id: string): Promise<void>;
  subscribe(onChange: () => void): () => void;
}

// ---------------------------------------------------------------- Send later, saved messages

/** A message waiting to be sent at its time. Only its writer sees it. */
export interface ScheduledMessage {
  id: string;
  conversationId: string;
  body: string;
  sendAt: string;
  /** Why it could not be sent; it then waits for its writer. */
  error: string | null;
}

/** A message you kept for later, with an optional reminder. Only you see that you saved it. */
export interface SavedMessage {
  message: Message;
  savedAt: string;
  remindAt: string | null;
}

export interface LaterApi {
  listScheduled(): Promise<ScheduledMessage[]>;
  schedule(conversationId: string, body: string, sendAt: string): Promise<void>;
  cancelScheduled(id: string): Promise<void>;
  listSaved(): Promise<SavedMessage[]>;
  /** Saves a message, or changes its reminder (null: none). */
  save(messageId: string, remindAt: string | null): Promise<void>;
  unsave(messageId: string): Promise<void>;
  subscribe(onChange: () => void): () => void;
}
