import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { BLANKS, DETAILS, isPublished, missing, valueOf, type Blank, type Details } from '../legal/details';
import en from '../legal/en';
import fr from '../legal/fr';
import * as security from '../legal/security';
import type { Block, LegalText } from '../legal/types';

const strings = (b: Block): string[] => typeof b === 'string' ? [b] : 'list' in b ? b.list : 'steps' in b ? b.steps : 'rows' in b ? b.rows.flat() : b.cards.flatMap((c) => [c.h, ...c.rows.flat()]);
const all = (t: LegalText) => t.sections.flatMap((s) => [s.h, ...s.body.flatMap(strings)]);
const marks = (x: string) => [...x.matchAll(/\[\[(\w+)\]\]/g)].map((m) => m[1]).sort();
/** Kind and number of items of every part, so that both languages say the same things in the same order. */
const shape = (t: LegalText) => t.sections.map((s) => s.body.map((b) => (typeof b === 'string' ? 'p' : 'cards' in b ? b.cards.map((c) => c.rows.length) : `${Object.keys(b)[0]}${Object.values(b)[0].length}`)));

const complete: Details = { approved: true, values: Object.fromEntries(Object.keys(BLANKS).map((k) => [k, 'x'])) };

describe('terms and privacy', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.location.hash = ''; });
  afterEach(cleanup);

  it('can’t be published with a blank, or before they are approved', () => {
    expect(isPublished(complete)).toBe(true);
    expect(isPublished({ ...complete, approved: false })).toBe(false);
    for (const k of Object.keys(BLANKS) as Blank[]) {
      expect(isPublished({ ...complete, values: { ...complete.values, [k]: ' ' } }), k).toBe(false);
      expect(isPublished({ ...complete, values: { ...complete.values, [k]: { en: 'x', fr: '' } } }), k).toBe(false);
    }
    expect(valueOf({ approved: false, values: { court: { en: 'a', fr: 'b' } } }, 'court', 'fr')).toBe('b');
  });

  it('are never marked approved while something is missing', () => {
    if (DETAILS.approved) expect(missing(DETAILS)).toEqual([]);
  });

  it.each(['terms', 'privacy'] as const)('say the same in both languages: %s', (which) => {
    expect(shape(fr[which])).toEqual(shape(en[which]));
    const a = all(en[which]), b = all(fr[which]);
    a.forEach((x, i) => expect(marks(b[i]), x).toEqual(marks(x)));
    const known = [...Object.keys(BLANKS), 'contact', 'terms', 'privacy'];
    expect(a.flatMap(marks).filter((m) => !known.includes(m))).toEqual([]);
  });

  it('the security page says the same in both languages, with the same proofs, and is open to everyone', async () => {
    expect(shape(security.fr)).toEqual(shape(security.en));
    const urls = (t: LegalText) => all(t).flatMap((x) => [...x.matchAll(/\((https:[^)]+)\)/g)].map((m) => m[1]));
    expect(urls(security.fr)).toEqual(urls(security.en));
    expect(all(security.en).join(' ')).toContain('EA Meet itself doesn’t have a security certificate yet');
    render(<App />);
    act(() => { window.location.hash = '#/security'; });
    expect(await screen.findByRole('heading', { level: 1, name: 'Security at EA Meet' })).toBeInTheDocument();
    expect(screen.queryByText('Draft, not in force.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Wasabi’s certificate' })).toHaveAttribute('href', 'https://docs.wasabi.com/docs/iso-27001-compliance');
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Security' })).toBeInTheDocument();
  });

  it('ask for every blank somewhere', () => {
    const used = new Set([...all(en.terms), ...all(en.privacy)].flatMap(marks).concat('updated'));
    expect(Object.keys(BLANKS).filter((k) => !used.has(k))).toEqual([]);
  });

  it('shows the draft in the preview, with its blanks marked, and links the two pages', async () => {
    render(<App />);
    act(() => { window.location.hash = '#/terms'; });
    expect(await screen.findByRole('heading', { level: 1, name: 'Terms of service' })).toBeInTheDocument();
    if (!isPublished(DETAILS)) expect(screen.getByText('Draft, not in force.')).toBeInTheDocument();
    expect(document.querySelectorAll('mark').length > 0).toBe(missing(DETAILS).length > 0);
    act(() => { within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Privacy' }).click(); });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Privacy notice'));
  });
});
