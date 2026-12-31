import { describe, expect, it } from 'vitest';
import { initials, avatarBackground, colorFromId } from '../lib/avatar';
import { computeStatus, IDLE_AFTER_MS, presenceRank } from '../lib/presence';
import { validateEmail, validateNewPassword, validateName, validateAvatar } from '../lib/validation';
import { consumeAuthRedirect, takePendingRoute } from '../lib/authRedirect';

describe('avatar', () => {
  it('makes initials like the design', () => {
    expect(initials('Amara Okafor')).toBe('AO');
    expect(initials('Scotty N.')).toBe('SN');
    expect(initials('kofi')).toBe('K');
    expect(initials('Léa Marie Fontaine')).toBe('LF');
    expect(initials('   ')).toBe('?');
  });
  it('wraps colour indexes and is stable per id', () => {
    expect(avatarBackground(9)).toBe(avatarBackground(0));
    expect(colorFromId('abc')).toBe(colorFromId('abc'));
    expect(colorFromId('abc')).toBeGreaterThanOrEqual(0);
  });
});

describe('presence', () => {
  const now = 1_000_000_000;
  it('is online while active', () => {
    expect(computeStatus({ choice: 'auto', now, lastActivity: now - 1000 })).toBe('online');
  });
  it('goes away after 5 idle minutes', () => {
    expect(computeStatus({ choice: 'auto', now, lastActivity: now - IDLE_AFTER_MS })).toBe('away');
  });
  it('respects a manual away', () => {
    expect(computeStatus({ choice: 'away', now, lastActivity: now })).toBe('away');
  });
  it('sorts online before away before offline', () => {
    expect(presenceRank('online')).toBeLessThan(presenceRank('away'));
    expect(presenceRank('away')).toBeLessThan(presenceRank('offline'));
  });
});

describe('validation', () => {
  it('checks emails', () => {
    expect(validateEmail('')).toMatch(/Enter/);
    expect(validateEmail('nope')).toMatch(/doesn’t look/);
    expect(validateEmail(' scotty@acme.com ')).toBeNull();
  });
  it('requires strong-enough passwords', () => {
    expect(validateNewPassword('Ab1')).toMatch(/8/);
    expect(validateNewPassword('Abcde1x')).toMatch(/8/);
    expect(validateNewPassword('abcdefgh1')).toMatch(/capital/);
    expect(validateNewPassword('ABCDEFGH1')).toMatch(/small/);
    expect(validateNewPassword('Abcdefghi')).toMatch(/number/);
    expect(validateNewPassword('Sunny4days')).toBeNull();
    expect(validateNewPassword('Aa1'.repeat(30))).toMatch(/72/);
    expect(validateNewPassword('P@ssw0rd!')).toMatch(/easy to guess/);
    expect(validateNewPassword('Mballa2026go', { email: 'n.mballa@acme.cm', name: 'Nadège Mballa' })).toMatch(/your name/);
  });
  it('checks names', () => {
    expect(validateName(' ')).not.toBeNull();
    expect(validateName('x'.repeat(81))).not.toBeNull();
    expect(validateName('Kofi')).toBeNull();
  });
  it('limits avatar type and size', () => {
    expect(validateAvatar(new File(['x'], 'a.gif', { type: 'image/gif' }))).toMatch(/PNG/);
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'a.png', { type: 'image/png' });
    expect(validateAvatar(big)).toMatch(/2 MB/);
    expect(validateAvatar(new File(['x'], 'a.png', { type: 'image/png' }))).toBeNull();
  });
});

describe('email link routing', () => {
  it('sends invite links to accept-invite and recovery links to reset-password', () => {
    expect(consumeAuthRedirect({ hash: '#access_token=t&type=invite' })).toBe('/accept-invite');
    expect(consumeAuthRedirect({ hash: '#/accept-invite#access_token=t&type=invite' })).toBe('/accept-invite');
    expect(takePendingRoute()).toBe('/accept-invite');
    expect(takePendingRoute()).toBeNull();
    expect(consumeAuthRedirect({ hash: '#access_token=t&type=recovery' })).toBe('/reset-password');
    expect(consumeAuthRedirect({ hash: '#error=access_denied' })).toBe('/login');
    expect(consumeAuthRedirect({ hash: '#/login' })).toBeNull();
  });
});
