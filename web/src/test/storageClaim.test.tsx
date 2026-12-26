import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from '../App';
import { backend } from '../lib/backend';

it('promises unlimited storage only when files are really kept without a limit', async () => {
  const real = await backend.companies.site();
  vi.spyOn(backend.companies, 'site').mockResolvedValue({ ...real, unlimitedFiles: false });
  render(<App />);
  expect(await screen.findByRole('link', { name: /^Company For up to 100 people, with 25 GB for files/ })).toBeInTheDocument();
  window.location.hash = '#/pricing';
  expect(await screen.findByText('25 GB for your files')).toBeInTheDocument();
  expect(screen.queryByText(/unlimited/i)).toBeNull();
});
