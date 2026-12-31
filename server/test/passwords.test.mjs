// The rule for a new password (src/passwords.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';
import { COMMON, easyToGuess, ownWords, passwordProblem } from '../src/passwords.mjs';

test('a new password needs 8 characters, a capital, a small letter and a number', () => {
  assert.match(passwordProblem('Abc12de'), /8 characters/);
  assert.match(passwordProblem('A1' + 'a'.repeat(80)), /72/);
  assert.match(passwordProblem('nocapital12'), /capital/);
  assert.match(passwordProblem('NOSMALL1234'), /small/);
  assert.match(passwordProblem('NoNumberHere'), /number/);
  assert.match(passwordProblem(undefined), /8 characters/);
  assert.equal(passwordProblem('Sunny4days'), null);
  assert.equal(passwordProblem('Trois petits Chats 7'), null);
});

test('the passwords everybody tries first are refused, however they are dressed up', () => {
  for (const pw of ['Password1', 'P@ssw0rd!', 'Passw0rd', 'Azerty123', 'Qwerty2026', 'Welcome2026!', 'Bienvenue1', 'Motdepasse1', 'EaMeet2026', 'Douala237!', 'Abcd1234', 'Aaaaaaaa1', 'A1234567b', 'Pa$$w0rd1']) {
    assert.match(passwordProblem(pw) ?? '', /easy to guess/, pw);
  }
  assert.equal(easyToGuess('Sunny4days'), false);
  assert.ok(COMMON.every((w) => /^[a-z]+$/.test(w)), 'the list holds small letters only');
});

test('someone’s own name and email address are refused in their password', () => {
  const who = { email: 'nadege.mballa@acme.cm', name: 'Nadège Mballa' };
  assert.deepEqual(ownWords(who), ['nadege', 'mballa', 'nadège']);
  for (const pw of ['Mballa2026go', 'xNADEGE77yz', 'Nadège4ever']) assert.match(passwordProblem(pw, who), /your name/, pw);
  assert.equal(passwordProblem('Sunny4days', who), null);
  assert.equal(passwordProblem('Lia2026Sunny', { email: 'lia@x.com', name: 'Lia Wu' }), null, 'short names are in many words: not counted');
});

test('the app’s forms check exactly the same rule (web/src/lib/passwordRules.ts)', async () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, '../../web/src/lib/passwordRules.ts'), 'utf8');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-meet-rules-'));
  const file = path.join(dir, 'rules.mjs');
  fs.writeFileSync(file, stripTypeScriptTypes(source));
  const app = await import(pathToFileURL(file).href);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(app.COMMON, COMMON);
  const who = { email: 'nadege.mballa@acme.cm', name: 'Nadège Mballa' };
  for (const pw of ['', 'Ab1', 'Abcde1x', 'abcdefgh1', 'ABCDEFGH1', 'Abcdefghi', 'Sunny4days', 'Password1', 'P@ssw0rd!', 'Pa$$w0rd1', 'Azerty123', 'Welcome2026!', 'EaMeet2026', 'Aaaaaaaa1',
    'A1234567b', 'Mballa2026go', 'Nadège4ever', 'Trois petits Chats 7', 'A1' + 'a'.repeat(80)]) {
    assert.equal(app.passwordProblem(pw, who), passwordProblem(pw, who), pw);
  }
});
