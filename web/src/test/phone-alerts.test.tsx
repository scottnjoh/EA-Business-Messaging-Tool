import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { backend } from '../lib/backend';
import { DEMO_PASSWORD } from '../lib/demoBackend';
import { DEMO_WORKSPACE_ID } from '../lib/demoChat';
import { alertsOn, alertSupport, chatFromHash, openFromAlert } from '../lib/phoneAlerts';
import { resetPrefs, setPrefs } from '../lib/prefs';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605';
const ua = (v: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(v);

/** A pretend phone browser that can receive alerts. */
function phoneBrowser(permission: NotificationPermission) {
  const sub = { options: {}, toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: vi.fn(async () => true) };
  const push = { getSubscription: vi.fn(async (): Promise<typeof sub | null> => null), subscribe: vi.fn(async () => { push.getSubscription.mockResolvedValue(sub); return sub; }) };
  const reg = { pushManager: push };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register: vi.fn(async () => reg), ready: Promise.resolve(reg), getRegistration: async () => reg } });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission, requestPermission: async () => permission });
  vi.spyOn(backend.alerts, 'key').mockResolvedValue('AQID');
  return { sub, push, on: vi.spyOn(backend.alerts, 'on').mockResolvedValue(), off: vi.spyOn(backend.alerts, 'off').mockResolvedValue() };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetPrefs();
  window.location.hash = '#/login';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

async function signIn() {
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByLabelText('Work email'), 'scotty@acme.com');
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('main', { name: '#product-launch' }, { timeout: 3000 });
  return user;
}
async function settings() {
  const user = await signIn();
  await user.click(screen.getAllByRole('button', { name: 'Settings' })[0]);
  await user.click(screen.getAllByRole('button', { name: /^Notifications/ }).at(-1)!);
  return user;
}

describe('phone alerts', () => {
  it('knows which phones can have them', () => {
    expect(alertSupport()).toBe('not-a-phone');
    ua(IPHONE);
    expect(alertSupport()).toBe('add-to-home-first');
    ua(ANDROID);
    expect(alertSupport()).toBe('unsupported');
    phoneBrowser('default');
    expect(alertSupport()).toBe('ok');
  });

  it('are turned on and off in Settings, and follow the alert level', async () => {
    ua(ANDROID);
    const p = phoneBrowser('granted');
    const user = await settings();
    await user.click(await screen.findByRole('button', { name: 'Turn on phone alerts' }));
    expect(await screen.findByText('On for this phone.')).toBeInTheDocument();
    expect(p.on).toHaveBeenLastCalledWith({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' }, level: 'mentions' });
    act(() => setPrefs({ notify: 'all' }));
    await waitFor(() => expect(p.on).toHaveBeenLastCalledWith(expect.objectContaining({ level: 'all' })));
    expect(p.push.subscribe).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    await screen.findByRole('button', { name: 'Turn on phone alerts' });
    expect(p.off).toHaveBeenCalled();
    expect(p.sub.unsubscribe).toHaveBeenCalled();
    expect(alertsOn()).toBe(false);
  }, 15_000);

  it('says so when the phone blocks them', async () => {
    ua(ANDROID);
    const p = phoneBrowser('denied');
    const user = await settings();
    await user.click(await screen.findByRole('button', { name: 'Turn on phone alerts' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your phone is blocking alerts');
    expect(p.on).not.toHaveBeenCalled();
  }, 15_000);

  it('a tapped alert opens its chat', async () => {
    expect(chatFromHash('#/app?ws=w1&chat=c1')).toEqual({ ws: 'w1', conv: 'c1' });
    expect(chatFromHash('#/?ws=w1&chat=c1')).toEqual({ ws: 'w1', conv: 'c1' }); // from an older sw.js
    expect(chatFromHash('#/login')).toBeNull();
    await signIn();
    act(() => openFromAlert({ ws: DEMO_WORKSPACE_ID, conv: 'd-dm' }));
    expect(await screen.findByRole('main', { name: 'Chat with Daniel Mensah' })).toBeInTheDocument();
  }, 15_000);
});
