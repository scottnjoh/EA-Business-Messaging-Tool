import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer, stopCluster } from './helpers.mjs';
import { smtpSend, createMailer, templates } from '../src/mail.mjs';

let s, ann, ben, ws;
before(async () => {
  s = await startServer();
  ann = await s.person('ann@x.com', 'Ann Admin');
  ben = await s.person('ben@x.com', 'Ben Member');
  ws = (await s.rpc(ann.token, 'list_workspaces'))[0].workspaces.id;
  await s.rpc(ann.token, 'add_workspace_member', { ws, member_email: 'ben@x.com' });
});
after(async () => { await s.stop(); stopCluster(); });

const invite = (who, email, workspaceId = ws) => s.call('POST', '/api/invite', { token: who.token, json: { email, workspaceId } });

test('an admin invites someone new; they set a name and password and are in the workspace', async () => {
  assert.equal((await invite(ben, 'new@x.com')).status, 403, 'members can’t invite');
  assert.equal((await invite(ann, 'not-an-email')).status, 400);
  assert.equal((await invite(ann, 'new@x.com', 'nope')).status, 400);
  const r = await invite(ann, '  New.Person@X.com ');
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  const mail = s.outbox().at(-1);
  assert.equal(mail.to, 'new.person@x.com');
  assert.match(mail.subject, /invited to Elite Advisors/);
  assert.ok(mail.text.includes('Ann Admin invited you'));
  const token = decodeURIComponent(/https:\/\/app\.meet\.test\/#\/accept-invite\?token_hash=([^\s"&<]+)/.exec(mail.text)[1]);
  assert.ok(mail.html.includes('/#/accept-invite?token_hash='));

  // Before they accept: listed in the workspace, but they can't sign in with a password.
  assert.ok((await s.rpc(ann.token, 'list_profiles', { ws })).some((p) => p.email === 'new.person@x.com'));
  assert.equal((await s.call('POST', '/api/auth/sign-in', { json: { email: 'new.person@x.com', password: '' } })).status, 400);

  const opened = await s.call('POST', '/api/auth/open-link', { json: { token, type: 'invite' } });
  assert.equal(opened.body.user.needsPassword, true);
  await s.call('POST', '/api/auth/password', { token: opened.body.token, json: { password: 'Sunny4days' } });
  await s.rpc(opened.body.token, 'update_my_profile', { patch: { full_name: 'Nina New' } });
  assert.deepEqual((await s.rpc(opened.body.token, 'list_workspaces')).map((w) => [w.workspaces.name, w.role]), [['Elite Advisors', 'member']]);
  assert.equal((await s.call('POST', '/api/auth/sign-in', { json: { email: 'new.person@x.com', password: 'Sunny4days' } })).status, 200);
  // Inviting them again says they already have an account.
  assert.equal((await invite(ann, 'new.person@x.com')).status, 409);
});

test('someone invited who never accepted can be invited again', async () => {
  assert.equal((await invite(ann, 'slow@x.com')).status, 200);
  const first = s.outbox().at(-1);
  assert.equal((await invite(ann, 'slow@x.com')).status, 200);
  const second = s.outbox().at(-1);
  assert.notEqual(first.text, second.text);
  const t1 = decodeURIComponent(/token_hash=([^\s"&<]+)/.exec(first.text)[1]);
  const t2 = decodeURIComponent(/token_hash=([^\s"&<]+)/.exec(second.text)[1]);
  assert.equal((await s.call('POST', '/api/auth/open-link', { json: { token: t1, type: 'invite' } })).status, 400, 'the older link is cancelled');
  assert.equal((await s.call('POST', '/api/auth/open-link', { json: { token: t2, type: 'invite' } })).status, 200);
  assert.equal((await s.app.db.one(`select count(*)::int as n from app.users where email = 'slow@x.com'`)).n, 1);
});

test('when the email can’t be sent, the admin is told', async () => {
  const broken = await startServer({}, { mailer: { mode: 'smtp', ready: true, send: async () => { throw new Error('connection refused'); } } });
  try {
    const a = await broken.person('a@x.com', 'A');
    const w = (await broken.rpc(a.token, 'list_workspaces'))[0].workspaces.id;
    const r = await broken.call('POST', '/api/invite', { token: a.token, json: { email: 'x@x.com', workspaceId: w } });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /Could not send the invite email/);
    // Password reset still answers the same (it must not reveal anything), and logs the failure.
    assert.equal((await broken.call('POST', '/api/auth/recover', { json: { email: 'a@x.com' } })).status, 200);
    assert.ok(broken.logs.some((l) => l.includes('reset link failed')));
  } finally {
    await broken.stop();
  }
});

// ---------------------------------------------------------------- Sending through SMTP

/** A tiny mail server for the test: speaks enough SMTP to accept one message over STARTTLS. */
function fakeSmtp({ key, cert, user, pass }) {
  const got = { messages: [], sawTls: false, authOk: false };
  const server = net.createServer((raw) => {
    let sock = raw;
    let secure = false;
    let authed = false;
    let inData = false;
    let data = '';
    const say = (l) => sock.write(`${l}\r\n`);
    const onLine = (line) => {
      if (inData) {
        if (line === '.') {
          inData = false;
          got.messages.push(data);
          data = '';
          return say('250 queued');
        }
        data += `${line}\n`;
        return undefined;
      }
      if (/^EHLO/i.test(line)) return sock.write(secure ? '250-fake\r\n250 AUTH PLAIN LOGIN\r\n' : '250-fake\r\n250 STARTTLS\r\n');
      if (/^STARTTLS/i.test(line)) {
        say('220 go ahead');
        raw.removeAllListeners('data');
        sock = new tls.TLSSocket(raw, { isServer: true, key, cert });
        secure = got.sawTls = true;
        return listen();
      }
      if (/^AUTH PLAIN /i.test(line)) {
        authed = Buffer.from(line.slice(11), 'base64').toString() === `\0${user}\0${pass}`;
        got.authOk ||= authed;
        return say(authed ? '235 ok' : '535 bad credentials');
      }
      if (/^(MAIL FROM|RCPT TO)/i.test(line)) return say(secure && authed ? '250 ok' : '530 authenticate first');
      if (/^DATA/i.test(line)) {
        inData = true;
        return say('354 send it');
      }
      if (/^QUIT/i.test(line)) return say('221 bye');
      return say('500 what?');
    };
    const listen = () => {
      let buf = '';
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          onLine(line);
        }
      });
      sock.on('error', () => {});
    };
    listen();
    say('220 fake smtp');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, got, close: () => server.close() })));
}

test('email goes out over SMTP with STARTTLS and a password, readable in any language', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-meet-smtp-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const key = fs.readFileSync(`${dir}/k.pem`);
  const cert = fs.readFileSync(`${dir}/c.pem`);
  const smtp = await fakeSmtp({ key, cert, user: 'MS_user', pass: 'secret pass' });
  try {
    const mailer = createMailer({ mode: 'smtp', from: 'no-reply@cm-ea.com', fromName: 'EA Meet', smtp: { host: 'localhost', port: smtp.port, user: 'MS_user', pass: 'secret pass' }, tlsOptions: { ca: cert } }, dir);
    await mailer.send({ to: 'someone@x.com', subject: 'Réinitialisez — EA Meet 🚀', text: 'Bonjour é\n.\nA line that is only a dot above must survive.', html: '<p>Bonjour é</p>' });
    assert.equal(smtp.got.sawTls, true);
    assert.equal(smtp.got.authOk, true);
    const m = smtp.got.messages[0];
    assert.match(m, /^From: EA Meet <no-reply@cm-ea\.com>$/m);
    assert.match(m, /^To: <someone@x\.com>$/m);
    assert.match(m, /^Subject: =\?UTF-8\?B\?/m);
    const parts = m.split(/--ea-[0-9a-f]+/);
    const text = Buffer.from(parts[1].split('\n\n')[1].replace(/\s/g, ''), 'base64').toString('utf8');
    assert.equal(text, 'Bonjour é\n.\nA line that is only a dot above must survive.');
    // Wrong password: refused, and nothing is sent. A certificate that isn't trusted: refused too.
    await assert.rejects(smtpSend({ host: 'localhost', port: smtp.port, user: 'MS_user', pass: 'wrong', tlsOptions: { ca: cert } }, { from: 'a@b.co', fromName: 'x', to: 'c@d.co', subject: 's', text: 't', html: 'h' }), /refused/);
    await assert.rejects(smtpSend({ host: 'localhost', port: smtp.port, user: 'MS_user', pass: 'secret pass' }, { from: 'a@b.co', fromName: 'x', to: 'c@d.co', subject: 's', text: 't', html: 'h' }));
    assert.equal(smtp.got.messages.length, 1);
    // An address that tries to add its own headers never reaches the mail server.
    await assert.rejects(mailer.send({ to: 'a@x.com\r\nBcc: spy@x.com', subject: 's', text: 't', html: 'h' }), /Bad email address/);
  } finally {
    smtp.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('email through the MailerSend API', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.mailersend.com/')) {
      calls.push({ url: String(url), init });
      return new Response('', { status: calls.length === 1 ? 202 : 422 });
    }
    return realFetch(url, init);
  };
  try {
    const mailer = createMailer({ mode: 'mailersend', from: 'no-reply@cm-ea.com', fromName: 'EA Meet', apiToken: 'mlsn.test' }, os.tmpdir());
    await mailer.send({ to: 'someone@x.com', subject: 'Hello', text: 't', html: '<p>h</p>' });
    assert.equal(calls[0].url, 'https://api.mailersend.com/v1/email');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer mlsn.test');
    assert.deepEqual(JSON.parse(calls[0].init.body), { from: { email: 'no-reply@cm-ea.com', name: 'EA Meet' }, to: [{ email: 'someone@x.com' }], subject: 'Hello', text: 't', html: '<p>h</p>' });
    await assert.rejects(mailer.send({ to: 'someone@x.com', subject: 'Hello', text: 't', html: 'h' }), /MailerSend refused the email \(422/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('emails show the logo when the server has a public address, and the name as text when not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-mail-'));
  const sent = async (logo) => {
    await createMailer({ mode: 'file', from: 'no-reply@cm-ea.com', fromName: 'EA Meet', logo }, dir).send({ to: 'someone@x.com', ...templates('fr').signup({ code: '123456' }) });
    const box = path.join(dir, 'outbox');
    const [file] = fs.readdirSync(box);
    const mail = JSON.parse(fs.readFileSync(path.join(box, file), 'utf8'));
    fs.rmSync(box, { recursive: true });
    return mail.html;
  };
  try {
    const html = await sent('https://meet.example.com/icons/email-logo.png');
    assert.match(html, /<img src="https:\/\/meet\.example\.com\/icons\/email-logo\.png"[^>]*alt="EA Meet"/);
    assert.match(await sent(''), />EA Meet<\/p>/);
    assert.doesNotMatch(await sent(''), /<img/);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
