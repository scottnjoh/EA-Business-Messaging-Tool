import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Loading, Opening } from '../ui/Loading';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const asApp = (standalone: boolean, lessMotion = false) =>
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone') ? standalone : q.includes('reduced-motion') ? lessMotion : false, addEventListener() {}, removeEventListener() {} }));

describe('the moving logo', () => {
  it('shows on a screen that loads, with what is loading in words', () => {
    const { container } = render(<Loading>Loading your workspace…</Loading>);
    expect(screen.getByRole('status')).toHaveTextContent('Loading your workspace…');
    expect(container.querySelectorAll('.logo-load rect')).toHaveLength(3);
    expect(container.querySelector('.logo-load')).toHaveAttribute('aria-hidden', 'true');
  });

  it('plays once when EA Meet opens from a phone’s home screen, then gets out of the way', () => {
    vi.useFakeTimers();
    asApp(true);
    const { container, unmount } = render(<Opening />);
    expect(container.querySelector('.opening .logo-load.once')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(2000); });
    expect(container.querySelector('.opening')).toBeNull();
    unmount();
    expect(render(<Opening />).container.querySelector('.opening')).toBeNull(); // not again in the same opening
  });

  it('does not play in a browser tab, or for people who asked for less motion', () => {
    asApp(false);
    expect(render(<Opening />).container.querySelector('.opening')).toBeNull();
    cleanup();
    asApp(true, true);
    expect(render(<Opening />).container.querySelector('.opening')).toBeNull();
  });
});
