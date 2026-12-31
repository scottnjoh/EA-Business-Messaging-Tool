import { attention, type ConsoleOverview, type Instance } from './consoleClients';
import { plural } from './format';

/**
 * The console's Agents page: EA Meet's automatic helpers, whether each one works, and what
 * went wrong lately, for every client or one (server/src/agents.mjs). Never messages or files.
 */

export interface AgentsReport {
  at: string;
  /** How far back it looks. */
  days: number;
  runs: { helper: string; at: string; ok: boolean; note: string; okAt: string | null }[];
  /** Emails that didn't go out, and helpers that stopped. */
  events: { id: string; at: string; helper: string; companyId: string | null; ok: boolean; kind: string; note: string }[];
  emails: { sent: number; failed: number; lastAt: string | null };
  calls: {
    calls: number;
    lastAt: string | null;
    bad: { id: string; at: string; companyId: string; guest: boolean; devices: string[]; failed: number; cut: number; rough: number; noMic: boolean }[];
    /** Guests who asked to join and gave up before anyone let them in. */
    unanswered: { id: string; at: string; companyId: string }[];
  };
  /** Files shared over an hour ago that are still only on the server. */
  waiting: { companyId: string; files: number }[];
  /** What deploy/auto-update.sh wrote down last. */
  update: string | null;
  /** What people sent with "Report a problem": the open ones first. */
  reports: Reported[];
}

export interface Reported {
  id: string; at: string; companyId: string | null; person: string; email: string | null; guest: boolean;
  topic: string; words: string; device: string; details: string; doneAt: string | null;
}
/** What a report is about, as people chose it in the app (web/src/screens/ReportProblem.tsx). */
export const TOPICS: Record<string, string> = { call: 'A call', sound: 'Sound', video: 'Camera or screen', messages: 'Messages', files: 'Files', alerts: 'Alerts', signin: 'Signing in', other: 'Something else' };

export type HelperId = 'calls' | 'emails' | 'payments' | 'files' | 'health' | 'updates';
/** ok: works. problem: something to look at. off: not set up. idle: nothing to tell yet. */
export type HelperState = 'ok' | 'problem' | 'off' | 'idle';

export interface Helper { id: HelperId; name: string; does: string; state: HelperState; says: string; at: string | null }
export interface Problem { id: string; at: string | null; helper: HelperId; clientId: string | null; text: string }

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The emails by their names in server/src/mail.mjs, as in "The invitation didn't go out". */
const EMAILS: Record<string, string> = {
  signup: 'code to register', join: 'invitation', invite: 'invitation', order: 'invoice', paid: 'payment confirmation', toCheck: 'notice to you about a payment', notFound: 'question about a payment',
  companyReady: 'welcome email', ending: 'reminder that a plan ends', arrived: 'notice to you about a new company', start: 'first trial email', guest: 'second trial email', after: 'last trial email',
  paused: 'notice of deactivation', active: 'notice of activation', recovery: 'password reset', changed: 'password changed', administrator: 'administrator added or removed', signin: 'sign-in link',
};
const howLong = (s: number) => (s < 90 ? plural(s, 'second') : plural(Math.round(s / 60), 'minute'));

export function callProblem(c: AgentsReport['calls']['bad'][number]): string {
  const what = [
    c.failed ? `did not connect with ${plural(c.failed, 'person', 'people')}` : '',
    c.cut >= 5 ? `lost its connection for at least ${howLong(c.cut)}` : '',
    c.rough >= 10 ? `had slow or unsteady internet for ${howLong(c.rough)}` : '',
    c.noMic ? 'had someone whose microphone was not available' : '',
  ].filter(Boolean);
  const list = what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what[what.length - 1]}` : what[0];
  return `A call ${list}. Reported by: ${c.devices.join(', ')}${c.guest ? ' (a guest was in the call)' : ''}.`;
}

/** Which helper something on the "Needs your attention" list belongs to. The rest is about the server itself. */
const OWNER: Record<string, HelperId> = { order: 'payments', due: 'payments', soon: 'payments', off: 'payments', in: 'health', quiet: 'health', full: 'health', files: 'health', bucket: 'files', backup: 'files', mail: 'emails' };

/** Everything on the page, for all clients or one. */
export function readAgents(r: AgentsReport, o: ConsoleOverview, instances: Instance[] | null, clientId?: string, now = Date.now()): { helpers: Helper[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const add = (helper: HelperId, id: string, at: string | null, text: string, client: string | null = null) => problems.push({ id, at, helper, clientId: client, text });
  const run = (name: string) => r.runs.find((x) => x.helper === name);
  const late = (name: string, most: number) => { const x = run(name); return !!x && now - Date.parse(x.at) > most; };

  // What is so right now: from the same list as the Overview.
  for (const a of attention(o, null, now)) {
    if (clientId && a.clientId !== clientId) continue;
    const kind = a.id.split('-')[0];
    const c = o.clients.find((x) => x.id === a.clientId);
    const helper = kind === 'soon' && c?.payment === 'trial' ? 'health' : OWNER[kind];
    if (helper && kind !== 'bucket') add(helper, a.id, null, a.text, a.clientId ?? null);
  }
  for (const w of r.waiting) add('files', `wait-${w.companyId}`, null, `${plural(w.files, 'shared file')} not copied to Wasabi yet. ${w.files === 1 ? 'It is' : 'They are'} safe on the server.`, w.companyId);

  // What happened, with its time.
  for (const e of r.events) {
    if (e.helper === 'emails') { if (!e.ok) add('emails', `e${e.id}`, e.at, `The ${EMAILS[e.kind] ?? 'email'} didn’t go out. ${e.note}.`, e.companyId); continue; }
    const id: HelperId = e.helper === 'letters' ? 'emails' : e.helper === 'files' ? 'files' : 'payments';
    if (!e.ok) add(id, `e${e.id}`, e.at, `${{ letters: 'The trial emails', files: 'Copying files to Wasabi', payments: 'The payment check' }[e.helper] ?? e.helper} stopped working.${run(e.helper)?.ok ? ' It works again now.' : ` ${e.note}`}`);
  }
  for (const c of r.calls.bad) add('calls', `c${c.id}`, c.at, callProblem(c), c.companyId);
  for (const g of r.calls.unanswered) add('calls', `g${g.id}`, g.at, 'A guest asked to join a call and left before anyone let them in.', g.companyId);
  const updateFailed = !!r.update && /FAILED|Did not update/.test(r.update);
  const updated = r.update ? /^(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC: /.exec(r.update) : null;
  const updatedAt = updated ? `${updated[1]}T${updated[2]}:00Z` : null;
  if (updateFailed && !clientId) add('updates', 'update', updatedAt, 'The last automatic update didn’t work, so the version before it is still running.');

  const of = (id: HelperId) => problems.filter((p) => p.helper === id);
  const today = (id: HelperId) => of(id).filter((p) => !p.at || now - Date.parse(p.at) < DAY).length;
  const state = (id: HelperId, bad = false, idle = false): HelperState => (bad || today(id) ? 'problem' : idle ? 'idle' : 'ok');
  const { mail, bucket, lastBackup, startedAt } = o.system;
  const clients = o.clients.filter((c) => (clientId ? c.id === clientId : !c.house));
  const last = `the last ${r.days} days`;
  const stuck = 'It has not run when it should have.';
  const stoppedOr = (name: string, most: number, text: string) => (late(name, most) ? stuck : run(name) && !run(name)!.ok ? run(name)!.note : text);
  const badCalls = new Set(r.calls.bad.map((c) => c.id)).size;

  const helpers: Helper[] = [
    {
      id: 'calls', name: 'Calls', does: 'Notes calls that didn’t connect, were cut off or had slow internet',
      state: state('calls', false, !r.calls.calls), at: r.calls.lastAt,
      says: r.calls.calls ? `${plural(r.calls.calls, 'call')} in ${last}, ${badCalls ? `${badCalls} with a problem` : 'none with a problem'}` : 'No calls noted yet. It starts with calls made after this page went live.',
    },
    {
      id: 'emails', name: 'Emails', does: 'Sends invitations, codes, invoices and the trial emails',
      state: mail === 'none' ? 'off' : state('emails', late('letters', HOUR) || run('letters')?.ok === false, !r.emails.sent && !r.emails.failed), at: r.emails.lastAt,
      says: mail === 'none' ? 'Email is not set up' : stoppedOr('letters', HOUR, r.emails.sent || r.emails.failed ? `${r.emails.sent.toLocaleString('en')} sent in ${last}, ${r.emails.failed || 'none'} failed` : 'No emails noted yet'),
    },
    {
      id: 'payments', name: 'Payments', does: `Reminds clients whose plan ends${o.settings.autoPause ? ' and deactivates those that don’t pay' : ''}`,
      state: state('payments', late('payments', 3 * HOUR) || run('payments')?.ok === false, !run('payments')), at: run('payments')?.at ?? null,
      says: stoppedOr('payments', 3 * HOUR, of('payments').length ? `${plural(of('payments').length, 'thing')} to look at` : 'Nothing is waiting'),
    },
    {
      id: 'files', name: 'Files and backups', does: 'Copies shared files to Wasabi and makes a backup every night',
      state: state('files', (!!bucket && (late('files', HOUR) || run('files')?.ok === false)), !lastBackup), at: clientId ? run('files')?.at ?? null : lastBackup,
      says: bucket && (late('files', HOUR) || run('files')?.ok === false) ? stoppedOr('files', HOUR, '')
        : of('files').some((p) => !p.at) ? 'Something is behind, see below' : `${bucket ? 'All files are at Wasabi' : 'Files stay on this server'}${clientId ? '' : lastBackup ? ', and the last backup worked' : ', no backup noted yet'}`,
    },
    {
      id: 'health', name: 'Client health', does: 'Spots clients that stopped using EA Meet, run out of room or are near the end of their trial',
      state: state('health', false, !clients.length), at: r.at,
      says: !clients.length ? 'No clients yet' : of('health').length ? `${plural(of('health').length, 'thing')} to look at` : clientId ? 'This client is doing fine' : 'All clients are doing fine',
    },
  ];
  if (!clientId) {
    const main = instances?.find((i) => i.lane === 'main');
    helpers.push({
      id: 'updates', name: 'Updates', does: 'Puts new versions of EA Meet online by itself, when nobody is in a call',
      state: state('updates', updateFailed, !r.update), at: updatedAt ?? startedAt,
      says: updateFailed ? 'The last update didn’t work' : `${main?.commit ? `Version ${main.commit.slice(0, 7)} is running` : 'EA Meet is running'}${r.update ? '' : ', no automatic update noted yet'}`,
    });
  }
  // Newest first; what is still so comes before what happened.
  problems.sort((a, b) => (a.at && b.at ? b.at.localeCompare(a.at) : Number(!!a.at) - Number(!!b.at)));
  return { helpers, problems };
}

// ---------- Demo mode ----------

const demoReports: Reported[] = [
  { id: 'r1', at: new Date(Date.now() - 2 * HOUR).toISOString(), companyId: 'mbalmayo', person: 'Nadège Mballa', email: 'nadege@mbalmayo.example', guest: false, topic: 'sound', words: 'Paul couldn’t hear me in this morning’s call. I could hear him.', device: 'Windows app', details: `${new Date(Date.now() - 2 * HOUR).toISOString().slice(0, 16)}Z · Windows app · en\nline: can send 48 kbps, lost 2% in 21% out, 310 ms`, doneAt: null },
  { id: 'r2', at: new Date(Date.now() - 3 * DAY).toISOString(), companyId: 'kribi', person: 'Mr Etoa', email: null, guest: true, topic: 'call', words: 'I waited five minutes and nobody let me in.', device: 'Android', details: '', doneAt: new Date(Date.now() - 2 * DAY).toISOString() },
];

export function demoAgents(id?: string): AgentsReport {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const mine = <T extends { companyId: string | null }>(list: T[]) => list.filter((x) => !id || x.companyId === id);
  const bad = mine([
    { id: '1', at: ago(3 * HOUR), companyId: 'mbalmayo', guest: true, devices: ['Android', 'Windows app'], failed: 0, cut: 18, rough: 140, noMic: false },
    { id: '2', at: ago(2 * DAY), companyId: 'kribi', guest: true, devices: ['iPhone or iPad'], failed: 1, cut: 0, rough: 0, noMic: false },
    { id: '3', at: ago(6 * DAY), companyId: 'mbalmayo', guest: false, devices: ['Windows browser'], failed: 0, cut: 0, rough: 0, noMic: true },
  ]);
  const events = mine([{ id: '1', at: ago(26 * HOUR), helper: 'emails', companyId: 'atlas', ok: false, kind: 'invite', note: 'jean@atlas.example: MailerSend refused the address' }]);
  return {
    at: ago(0), days: 30,
    runs: [{ helper: 'payments', at: ago(24 * MINUTE), ok: true, note: '', okAt: ago(24 * MINUTE) }, { helper: 'letters', at: ago(3 * MINUTE), ok: true, note: '', okAt: ago(3 * MINUTE) }, { helper: 'files', at: ago(MINUTE / 2), ok: true, note: '', okAt: ago(MINUTE / 2) }],
    events, emails: { sent: id ? 9 : 148, failed: events.length, lastAt: ago(41 * MINUTE) },
    calls: { calls: id ? 12 : 119, lastAt: ago(52 * MINUTE), bad, unanswered: mine([{ id: '1', at: ago(4 * DAY), companyId: 'kribi' }]) },
    reports: mine(demoReports),
    waiting: [], update: `${ago(9 * HOUR).slice(0, 16).replace('T', ' ')} UTC: Updated to ${'b'.repeat(40)}.`,
  };
}
