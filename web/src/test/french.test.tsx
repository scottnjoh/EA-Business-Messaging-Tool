import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

describe('EA Meet in French', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    window.location.hash = '#/login';
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
    document.documentElement.lang = 'en';
    vi.resetModules();
  });

  it('shows the screens in French, and names and messages as they were written', async () => {
    localStorage.setItem('eameet.lang', 'fr');
    const { App } = await import('../App');
    const { DEMO_PASSWORD } = await import('../lib/demoBackend');
    const user = userEvent.setup();
    render(<App />);
    expect(document.documentElement.lang).toBe('fr');
    await user.type(await screen.findByLabelText('Adresse e-mail professionnelle'), 'scotty@acme.com');
    await user.type(screen.getByLabelText('Mot de passe'), DEMO_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    await user.click((await screen.findAllByRole('button', { name: 'Paramètres' }))[0]);
    await user.click((await screen.findAllByRole('button', { name: /^Apparence/ }))[0]);
    expect(await screen.findByRole('radio', { name: /Français/ })).toBeChecked();
    expect(screen.getAllByText('client-success').length).toBeGreaterThan(0);
  });

  it('writes numbers, sizes, dates and server messages the French way', async () => {
    localStorage.setItem('eameet.lang', 'fr');
    const { count, said, decimal, frenchSpaces, lang } = await import('../lib/i18n');
    expect(lang).toBe('fr');
    expect([count(0, 'member', 'members'), count(1, 'member', 'members'), count(3, 'member', 'members')]).toEqual(['0 membre', '1 membre', '3 membres']);
    expect(decimal(1.25)).toMatch(/^1,[23]$/);
    expect(frenchSpaces('Quoi ? « Rien »')).toBe('Quoi\u202f? «\u00a0Rien\u00a0»');
    expect(said('Please sign in again.')).toBe('Reconnectez-vous.');
    expect(said('Something nobody translated')).toBe('Something nobody translated');
  });

  it('starts in the browser’s language, and stays English for everyone else', async () => {
    const language = vi.spyOn(window.navigator, 'language', 'get');
    language.mockReturnValue('fr-CM');
    expect((await import('../lib/i18n')).lang).toBe('fr');
    vi.resetModules();
    language.mockReturnValue('de-DE');
    expect((await import('../lib/i18n')).lang).toBe('en');
    vi.resetModules();
    language.mockReturnValue('fr-CM');
    localStorage.setItem('eameet.lang', 'en');
    const { lang, t } = await import('../lib/i18n');
    expect([lang, t('Hello {0}', ['Ann'])]).toEqual(['en', 'Hello Ann']);
    language.mockRestore();
  });
});
