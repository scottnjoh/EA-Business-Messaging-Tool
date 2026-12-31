import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from '../App';
import { backend } from '../lib/backend';

it('promises unlimited storage only when files are really kept without a limit', async () => {
  const real = await backend.companies.site();
  vi.spyOn(backend.companies, 'site').mockResolvedValue({ ...real, unlimitedFiles: false });
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'One price per person' })).toBeInTheDocument();
  expect(screen.queryByText(/unlimited/i)).toBeNull();
  window.location.hash = '#/pricing';
  expect(await screen.findByText('25 GB for your files')).toBeInTheDocument();
  expect(screen.queryByText(/unlimited/i)).toBeNull();
});
