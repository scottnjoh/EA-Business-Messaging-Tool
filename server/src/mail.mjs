// Sends EA Meet's emails (invites, password resets, sign-in links) through MailerSend:
// either its web API (MAILERSEND_API_TOKEN) or SMTP (SMTP_HOST, SMTP_USER, SMTP_PASS).
// MAIL_MODE=file writes emails to <data folder>/outbox instead, for trying things out.
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { frenchTemplates } from './mail.fr.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The name on top of every email. Where the server has a public address, its picture takes this line's place. */
const NAME_LINE = '<p style="margin:0 0 20px;font-size:18px;font-weight:700;color:#C2473B">EA Meet</p>';
const namePicture = (src) => `<img src="${esc(src)}" width="150" height="25" alt="EA Meet" style="display:block;margin:0 0 22px;border:0;font-size:18px;font-weight:700;color:#C2473B">`;

/** One plain layout for every email: a heading, a few lines, one button, and the link in full. */
function layout({ heading, lines, button, link, code, footer, lang = 'en' }) {
  const fr = lang === 'fr';
  const enter = fr ? (link ? 'Ou saisissez ce code dans EA Meet' : 'Saisissez ce code dans EA Meet') : `${link ? 'Or enter' : 'Enter'} this code in EA Meet`;
  const colon = fr ? '\u00a0:' : ':';
  const text = [heading, '', ...lines, '', link ? `${button}${colon} ${link}` : '', code ? `${enter}${colon} ${code}` : '', '', footer].filter((l) => l !== null).join('\n');
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;background:#FAF8F5;font-family:Inter,Segoe UI,Arial,sans-serif;color:#2B2F36">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:14px;padding:32px">
<tr><td>
${NAME_LINE}
<h1 style="margin:0 0 12px;font-size:22px">${esc(heading)}</h1>
${lines.map((l) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${esc(l)}</p>`).join('\n')}
${link ? `<p style="margin:24px 0"><a href="${esc(link)}" style="background:#C2473B;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px;display:inline-block">${esc(button)}</a></p>` : ''}
${code ? `<p style="margin:0 0 12px;font-size:15px">${enter}${colon}</p><p style="margin:0 0 20px;font-size:28px;font-weight:700;letter-spacing:6px">${esc(code)}</p>` : ''}
${link ? `<p style="margin:0 0 12px;font-size:12px;color:#5C6370;word-break:break-all">${fr ? 'Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur' : 'If the button doesn’t work, copy this address into your browser'}${colon}<br>${esc(link)}</p>` : ''}
<p style="margin:20px 0 0;font-size:12px;color:#5C6370">${esc(footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}

/** Names people chose themselves go into emails: keep them from turning into a clickable link. */
const plain = (s) => String(s ?? '').replace(/[\r\n<>]+/g, ' ').replace(/https?:\/\//gi, '').replace(/\.(?=\S)/g, '. ').trim().slice(0, 80);
const money = (o, locale = 'en-US') => {
  // The CFA franc has no cents, and people write it FCFA.
  const cfa = o.currency === 'XAF';
  const due = Number(o.total ?? o.amount); // with VAT, when there is any
  const digits = cfa && Number.isInteger(due) ? 0 : 2;
  const n = due.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const cur = cfa ? 'FCFA' : o.currency;
  return locale === 'en-US' ? `${cur} ${n}` : `${n} ${cur}`;
};
const date = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** How to pay, one line each, from what the owner filled in for invoices. */
const waysToPay = (s, words) => [['MTN Mobile Money', s.mtn, s.mtn_name], ['Orange Money', s.orange, s.orange_name]].filter(([, n]) => n)
  .map(([kind, n, name]) => `${kind}: ${n}${name ? `, ${words.name} ${name}` : ''}`).concat(s.bank ? [`${words.bank}: ${String(s.bank).replace(/\s*\n\s*/g, ', ')}`] : []);

/** What a problem is about, as in web/src/screens/ReportProblem.tsx. */
const PROBLEMS = { call: 'a call', sound: 'the sound', video: 'the camera or the screen', messages: 'messages', files: 'files', alerts: 'alerts', signin: 'signing in', other: 'something else' };

const english = {
  /** Confirms an address before an account exists. */
  signup: ({ code }) => ({
    subject: `${code} is your EA Meet code`,
    ...layout({
      heading: 'Confirm your email address',
      lines: ['Enter this code on the EA Meet page to continue.'],
      code,
      footer: 'The code works once, for 30 minutes. If you didn’t ask for it, ignore this email: nothing happens without the code.',
    }),
  }),
  /** For someone who already uses EA Meet with another company. */
  join: ({ link, workspace, inviter }) => ({
    subject: `${plain(workspace)} invited you on EA Meet`,
    ...layout({
      heading: 'You’re invited to another workspace',
      lines: [`${plain(inviter) || 'An admin'} invited you to join ${plain(workspace)} on EA Meet.`, 'You keep your account and password. If you join, its members can see your name, email address and profile picture.'],
      button: 'See the invitation',
      link,
      footer: 'This link works for 7 days. If you weren’t expecting it, you can ignore this email.',
    }),
  }),
  /** With the seller's details filled in, the order is a pro forma invoice; without, instructions the owner wrote. */
  order: ({ order: o, company, instructions, link }) => ({
    subject: `EA Meet ${o.seller ? 'pro forma invoice' : 'order'} ${o.number}: ${money(o)}`,
    ...layout({
      heading: `${o.seller ? 'Pro forma invoice' : 'Order'} ${o.number}`,
      lines: [
        `${plain(company)}: ${o.plan} plan, ${o.people} ${o.people === 1 ? 'person' : 'people'}, ${o.months} ${o.months === 1 ? 'month' : 'months'}.`,
        `To pay: ${money(o)}. Please give the order number ${o.number} with your payment.`,
        ...(o.seller ? waysToPay(o.seller, { name: 'in the name of', bank: 'Bank transfer' }) : instructions ? String(instructions).split(/\n+/).filter(Boolean) : ['We’ll contact you with how to pay.']),
        ...(o.seller ? ['When you have paid, open the invoice and enter the reference from the message you get.'] : []),
      ],
      button: o.seller ? 'Open the invoice' : 'Open Company and billing',
      link,
      footer: 'Your plan starts when we have received your payment.',
    }),
  }),
  paid: ({ order: o, company, link }) => ({
    subject: o.invoice_number ? `Payment received: EA Meet invoice ${o.invoice_number}` : `Payment received for EA Meet order ${o.number}`,
    ...layout({
      heading: 'Payment received',
      lines: [`Thank you. We received ${money(o)} for ${plain(company)} (order ${o.number}).`, `Your ${o.plan} plan for ${o.people} ${o.people === 1 ? 'person' : 'people'} runs until ${date(o.paid_until)}.`,
        ...(o.invoice_number ? [`Your invoice is ${o.invoice_number}. You can print it or save it as a PDF.`] : [])],
      button: o.invoice_number ? 'Open the invoice' : 'Open Company and billing',
      link,
      footer: 'Keep this email as your receipt.',
    }),
  }),
  /** To the platform owner: a client says it has paid. */
  toCheck: ({ order: o, company, link }) => ({
    subject: `Check a payment: ${money(o)} from ${plain(company)}`,
    ...layout({
      heading: 'A client says it has paid',
      lines: [`${plain(company)}: ${money(o)} for order ${o.number}.`, `Reference: ${plain(o.client_reference)}${o.client_paid_from ? `, paid from ${plain(o.client_paid_from)}` : ''}.`,
        'Look for this payment in your mobile money messages or bank account. Then press “Payment received” in the console, and the account is active at once.'],
      button: 'Open the console',
      link,
      footer: 'Anybody can type a reference, so nothing is active before you confirm.',
    }),
  }),
  notFound: ({ order: o, reference, company, link }) => ({
    subject: `We can’t find your payment for ${o.number}`,
    ...layout({
      heading: 'We can’t find your payment',
      lines: [`We looked for ${money(o)} from ${plain(company)} for order ${o.number}, with the reference ${plain(reference)}, but we don’t see it.`, 'Please check the reference in the message you got when you paid, and enter it again.'],
      button: o.seller ? 'Open the invoice' : 'Open Company and billing',
      link,
      footer: 'If the money has left your account, reply to us with a picture of the message.',
    }),
  }),
  /** For someone who already has an account: their new company was set up for them. */
  companyReady: ({ company, link }) => ({
    subject: `${plain(company)} is ready on EA Meet`,
    ...layout({
      heading: `${plain(company)} is ready`,
      lines: ['Your company was set up on EA Meet, and you are its admin.', 'Sign in as usual. You will find it in the list of workspaces at the top left, where you can also invite your colleagues.'],
      button: 'Open EA Meet',
      link,
      footer: 'You got this email because EA Meet set up this company with your address. If that’s a mistake, reply to the person who set it up.',
    }),
  }),
  ending: ({ company, endsAt, trial, link }) => ({
    subject: `Your EA Meet ${trial ? 'free trial' : 'plan'} ends on ${date(endsAt)}`,
    ...layout({
      heading: `${trial ? 'Your free trial' : 'Your plan'} ends on ${date(endsAt)}`,
      lines: [`${plain(company)} can keep using EA Meet by ${trial ? 'choosing a plan' : 'renewing its plan'} before then.`, 'Without a paid plan the account is paused some days later: everyone can still read, but not send messages, call or share files. Nothing is deleted.'],
      button: 'Open Company and billing',
      link,
      footer: 'If you have already paid, you can ignore this email.',
    }),
  }),
  /** To the platform owner: a company registered. Reply goes to the person who did. */
  arrived: ({ company, person, email, country, size, endsAt, link }) => ({
    subject: `New company on EA Meet: ${plain(company)}`,
    ...layout({
      heading: `${plain(company)} started a free trial`,
      lines: [`${plain(person) || 'Someone'} registered it, with the address ${email}.`, [country && `Country: ${plain(country)}.`, size && `People: ${plain(size)}.`, endsAt && `The trial ends on ${date(endsAt)}.`].filter(Boolean).join(' '),
        'Reply to this email to welcome them and offer your help. A call in the first days makes the difference.'].filter(Boolean),
      button: 'Open the console',
      link,
      footer: 'You got this email because your address is the contact address of EA Meet.',
    }),
  }),
  /** To the platform owner: someone pressed "Report a problem". Reply goes to them, unless they are a guest. */
  problem: ({ person, guest, email, company, topic, words, device, details, link, console: toConsole }) => ({
    subject: `Problem reported: ${plain(PROBLEMS[topic])}${company ? ` (${plain(company)})` : ''}`,
    ...layout({
      heading: `${plain(person) || 'Someone'} has a problem: ${PROBLEMS[topic]}`,
      lines: [[guest ? 'A guest in a call' : email, company && `at ${plain(company)}`, `on: ${device}`].filter(Boolean).join(', ') + '.',
        ...String(words).split('\n').filter(Boolean).map((l) => `> ${l}`),
        guest ? 'A guest has no address here: ask the person who invited them.' : 'Reply to this email to answer them.',
        details && `Technical details: ${details.slice(0, 1500).replace(/\s*\n\s*/g, ' / ')}`].filter(Boolean),
      button: toConsole ? 'Open it in the console' : 'Open EA Meet',
      link,
      footer: 'You got this email because your address is the contact address of EA Meet.',
    }),
  }),
  /** Help during the free trial, to the company's first admin. */
  start: ({ company, link, stop }) => ({
    subject: 'Three steps to start well with EA Meet',
    ...layout({
      heading: 'Three steps to start well',
      lines: [`${plain(company)} is on EA Meet. Today, do only this:`, '1. Invite your colleagues.', '2. Create a channel for a project you are working on.', '3. Put in it the file everyone keeps asking for.', 'A question? Reply to this email. A person reads it.'],
      button: 'Open EA Meet',
      link,
      footer: `You get up to three of these emails around your free trial. To stop them: ${stop}`,
    }),
  }),
  guest: ({ company, link, stop }) => ({
    subject: 'Invite a client to a call, with nothing to install',
    ...layout({
      heading: 'Invite a client, with nothing to install',
      lines: [`For the next call between ${plain(company)} and a client, try this: start the call, choose “Add people”, then “Copy guest link”.`, 'Send them the link. They type their name, and you let them in.', 'Reply to this email and tell us what they thought of it.'],
      button: 'Open EA Meet',
      link,
      footer: `You get up to three of these emails around your free trial. To stop them: ${stop}`,
    }),
  }),
  after: ({ company, link, stop }) => ({
    subject: 'What was missing in EA Meet?',
    ...layout({
      heading: 'Your free trial is over',
      lines: [`The messages and files of ${plain(company)} are still there. You can carry on by choosing a plan.`, 'If EA Meet wasn’t right for you, we have one question: what was missing? Reply with one line. It really helps us.'],
      button: 'Open Company and billing',
      link,
      footer: `This is the last of these emails. To stop them: ${stop}`,
    }),
  }),
  paused: ({ company, unpaid, link }) => ({
    subject: `${plain(company)} is paused on EA Meet`,
    ...layout({
      heading: 'Your account is paused',
      lines: [unpaid ? `The plan for ${plain(company)} has ended and wasn’t renewed.` : `EA Meet has paused the account of ${plain(company)}.`,
        'Everyone can still read, but not send messages, call or share files. Nothing is deleted.',
        unpaid ? 'It starts again as soon as we have received your payment.' : 'Please contact EA Meet to start it again.'],
      button: 'Open Company and billing',
      link,
      footer: 'You got this email because you are an admin of this company.',
    }),
  }),
  active: ({ company, link }) => ({
    subject: `${plain(company)} is active again on EA Meet`,
    ...layout({ heading: 'Your account is active again', lines: [`Everyone at ${plain(company)} can use EA Meet as before.`], button: 'Open EA Meet', link, footer: 'You got this email because you are an admin of this company.' }),
  }),
  invite: ({ link, workspace, inviter }) => ({
    subject: `You’re invited to ${plain(workspace) || 'EA Meet'}`,
    ...layout({
      heading: 'You’re invited 👋',
      lines: [`${plain(inviter) || 'Your admin'} invited you to join ${plain(workspace) || 'the team'} on EA Meet, where the team chats, calls and shares files.`, 'Press the button to set up your account. You’ll choose your password next.'],
      button: 'Set up my account',
      link,
      footer: 'This link works once, for 7 days. If you weren’t expecting it, you can ignore this email.',
    }),
  }),
  /** To all administrators of EA Meet, and to the person: who may open the console has changed. */
  administrator: ({ person, email, by, added, link }) => ({
    subject: added ? `${plain(person)} is now an administrator of EA Meet` : `${plain(person)} is no longer an administrator of EA Meet`,
    ...layout({
      heading: added ? 'A new administrator' : 'An administrator was removed',
      lines: [added ? `${plain(by)} gave ${plain(person)} (${email}) access to the EA Meet console, with all clients, prices and payments.` : `${plain(by)} took away the access of ${plain(person)} (${email}) to the EA Meet console.`,
        added ? 'The console opens once two-step sign-in is on: in EA Meet, open Settings, then Privacy and security.' : ''].filter(Boolean),
      button: 'Open the console',
      link,
      footer: 'If you didn’t expect this, tell the other administrators at once and change your password.',
    }),
  }),
  /** To someone who has just been made an administrator: how to get into the console. */
  administratorWelcome: ({ by, link }) => ({
    subject: 'You are now an administrator of EA Meet',
    ...layout({
      heading: 'Set up your access to the console',
      lines: [`${plain(by)} made you an administrator of EA Meet. The console shows all clients, prices and payments.`,
        'You sign in with your own EA Meet email address and password. Nobody is sent a password by email: if you never chose one, or forgot it, the setup lets you choose a new one.',
        'The console also needs two-step sign-in (a code from an app on your phone). The setup turns it on with you. It takes about five minutes.'],
      button: 'Set up my access',
      link,
      footer: 'If you didn’t expect this, tell the other administrators at once.',
    }),
  }),
  changed: ({ link }) => ({
    subject: 'Your EA Meet password was changed',
    ...layout({
      heading: 'Your password was changed',
      lines: ['The password of your EA Meet account has just been changed, and your other devices were signed out.', 'If it wasn’t you, choose a new password now and tell your company’s admin.'],
      button: 'It wasn’t me',
      link,
      footer: 'If it was you, you have nothing to do.',
    }),
  }),
  recovery: ({ link }) => ({
    subject: 'Reset your EA Meet password',
    ...layout({
      heading: 'Reset your password',
      lines: ['Someone asked to reset the password for this EA Meet account. Press the button to choose a new one.'],
      button: 'Choose a new password',
      link,
      footer: 'This link works once, for 1 hour. If it wasn’t you, ignore this email: your password stays the same.',
    }),
  }),
  signin: ({ link, code }) => ({
    subject: 'Your EA Meet sign-in link',
    ...layout({
      heading: 'Sign in to EA Meet',
      lines: ['Press the button to sign in. No password needed.'],
      button: 'Sign in',
      link,
      code,
      footer: 'The link and the code work once, for 1 hour. If it wasn’t you, ignore this email.',
    }),
  }),
};
const french = frenchTemplates({ layout, plain, money, waysToPay });

/** Each email says which one it is, for the console's Agents page. */
const named = (set) => Object.fromEntries(Object.entries(set).map(([kind, write]) => [kind, (values) => ({ kind, ...write(values) })]));
const byLang = { en: named(english), fr: named(french) };

/** The emails by language: templates('fr').invite({ … }). Anything but French is English. */
export const templates = (lang) => (lang === 'fr' ? byLang.fr : byLang.en);

// ---------------------------------------------------------------- SMTP

const b64lines = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

function mime({ from, fromName, to, replyTo, subject, text, html }) {
  const boundary = `ea-${crypto.randomBytes(12).toString('hex')}`;
  return [
    `From: ${header(fromName)} <${from}>`,
    `To: <${to}>`,
    ...(replyTo ? [`Reply-To: <${replyTo}>`] : []),
    `Subject: ${header(subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(16).toString('hex')}@${from.split('@')[1]}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64lines(text),
    `--${boundary}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64lines(html),
    `--${boundary}--`, '',
  ].join('\r\n');
}

/** A minimal SMTP sender: STARTTLS on port 587/2525, or TLS from the start on 465. */
export async function smtpSend(o, message) {
  const { host, port, user, pass, tlsOptions = {} } = o;
  let sock = await new Promise((resolve, reject) => {
    const s = port === 465 ? tls.connect({ host, port, servername: host, ...tlsOptions }) : net.connect(port, host);
    s.once(port === 465 ? 'secureConnect' : 'connect', () => resolve(s));
    s.once('error', reject);
  });
  sock.setTimeout(20_000, () => sock.destroy(new Error('The mail server took too long to answer')));
  let buf = '';
  let waiting = null;
  const feed = (s) => {
    s.on('data', (d) => {
      buf += d.toString('utf8');
      // A reply ends with a line like "250 text" (a dash after the number means more lines follow).
      const m = /(?:^|\r\n)(\d{3}) [^\r\n]*\r\n$/.exec(buf);
      if (m && waiting) {
        const w = waiting;
        const all = buf;
        waiting = null;
        buf = '';
        w.resolve({ code: Number(m[1]), text: all.trim() });
      }
    });
    s.on('error', (e) => waiting?.reject(e));
    s.on('close', () => waiting?.reject(new Error('The mail server closed the connection')));
  };
  feed(sock);
  const reply = () => new Promise((resolve, reject) => (waiting = { resolve, reject }));
  const say = async (line, want) => {
    if (line !== null) sock.write(`${line}\r\n`);
    const r = await reply();
    if (!want.includes(r.code)) throw new Error(`The mail server refused (${r.text.split('\r\n').pop()})`);
    return r;
  };
  try {
    await say(null, [220]);
    let hello = await say('EHLO ea-meet', [250]);
    if (port !== 465) {
      if (!/STARTTLS/i.test(hello.text)) throw new Error('The mail server does not offer a secure connection (STARTTLS)');
      await say('STARTTLS', [220]);
      sock.removeAllListeners('data');
      sock = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: sock, servername: host, ...tlsOptions }, () => resolve(s));
        s.once('error', reject);
      });
      feed(sock);
      hello = await say('EHLO ea-meet', [250]);
    }
    if (user) await say(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`, [235]);
    await say(`MAIL FROM:<${message.from}>`, [250]);
    await say(`RCPT TO:<${message.to}>`, [250, 251]);
    await say('DATA', [354]);
    await say(`${mime(message)}\r\n.`, [250]);
    sock.write('QUIT\r\n');
  } finally {
    sock.end();
  }
}

// ---------------------------------------------------------------- The mailer

export function createMailer(cfg, dataDir) {
  const { mode, from, fromName } = cfg;
  return {
    mode,
    ready: mode !== 'none',
    async send({ to, replyTo, subject, text, html: plainHtml }) {
      if (/[\r\n<>]/.test(`${to}${replyTo ?? ''}`) || /[\r\n]/.test(subject)) throw new Error('Bad email address');
      const html = cfg.logo ? plainHtml.replace(NAME_LINE, namePicture(cfg.logo)) : plainHtml;
      const message = { from, fromName, to, ...(replyTo ? { replyTo } : {}), subject, text, html };
      if (mode === 'file') {
        const dir = path.join(dataDir, 'outbox');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`), JSON.stringify(message, null, 2));
        return;
      }
      if (mode === 'mailersend') {
        const res = await fetch('https://api.mailersend.com/v1/email', {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfg.apiToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ from: { email: from, name: fromName }, to: [{ email: to }], ...(replyTo ? { reply_to: { email: replyTo } } : {}), subject, text, html }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) throw new Error(`MailerSend refused the email (${res.status}: ${(await res.text()).slice(0, 200)})`);
        return;
      }
      if (mode === 'smtp') return smtpSend({ ...cfg.smtp, tlsOptions: cfg.tlsOptions }, message);
      throw new Error('Email is not set up on the server yet (see docs/SERVER-SETUP.md).');
    },
  };
}
