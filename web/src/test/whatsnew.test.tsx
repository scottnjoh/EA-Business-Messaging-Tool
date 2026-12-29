import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import list from '../whatsNew.json';

const NEXT = [{ n: list[0].n + 1, date: '2027-01-05', en: ['Longer voice notes'], fr: ['Des messages vocaux plus longs'] }, ...list];
const reload = vi.fn();
let served: unknown = NEXT;

/** EA Meet as it opens, with a clock the test moves. */
async function open() {
  vi.resetModules();
  const { WhatsNew } = await import('../screens/WhatsNew');
  return render(<WhatsNew />);
}
const wait = (min: number) => act(async () => { await vi.advanceTimersByTimeAsync(min * 60_000); });
const card = () => screen.queryByRole('complementary');

beforeEach(() => {
  localStorage.clear();
  reload.mockClear();
  served = NEXT;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => { if (served === 'page') throw new SyntaxError('<'); return served; } })));
  vi.stubGlobal('location', { ...window.location, reload });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a new version of EA Meet', () => {
  it('is offered while EA Meet is open, with what changed, and fetched at a press', async () => {
    await open();
    expect(card()).toBeNull(); // someone new isn't told about the past
    await wait(12);
    expect(card()).toHaveTextContent('A new version of EA Meet is ready');
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Longer voice notes']);
    await userEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('eameet.whatsNew')).toBe(String(NEXT[0].n)); // not told twice
  });

  it('can wait, and never throws away a message without asking', async () => {
    await open();
    await wait(12);
    document.body.insertAdjacentHTML('beforeend', '<textarea>Dear all</textarea>');
    vi.stubGlobal('confirm', vi.fn(() => false));
    await userEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(reload).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(card()).toBeNull();
    await wait(30);
    expect(card()).toBeNull();
  });

  it('stays quiet when there is nothing to tell, or the server has no list', async () => {
    served = list;
    await open();
    await wait(12);
    served = 'page';
    await wait(12);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
  });

  it('that installed itself says once what changed', async () => {
    localStorage.setItem('parley.prefs.v1', '{}'); // used EA Meet before
    await open();
    expect(card()).toHaveTextContent('EA Meet was updated');
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(list[0].en[0]);
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));
    cleanup();
    await open();
    expect(card()).toBeNull();
  });

  it('comes with the Windows app’s own update', async () => {
    const install = vi.fn(async () => {});
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    vi.doMock('@tauri-apps/plugin-updater', () => ({ check: async () => ({ version: '0.3.99', body: JSON.stringify(NEXT), downloadAndInstall: install }) }));
    await open();
    await act(async () => { await (await import('../lib/desktop')).checkForUpdate(); });
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Longer voice notes']);
    await userEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(install).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the list of changes', () => {
  it('is short, in both languages, newest first, and never uses a number twice', () => {
    expect(list.map((r) => r.n)).toEqual([...new Set(list.map((r) => r.n))].sort((a, b) => b - a));
    expect(list.length).toBeLessThanOrEqual(15);
    for (const r of list) {
      expect(r.en.length).toBe(r.fr.length);
      expect(r.en.length).toBeGreaterThan(0);
      expect(r.en.length).toBeLessThanOrEqual(4);
      for (const l of [...r.en, ...r.fr]) expect(l.length).toBeLessThanOrEqual(110);
    }
  });
});
