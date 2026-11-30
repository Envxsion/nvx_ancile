/**
 * H5a: the desktop "What changed" sheet, the first time the app opens after the update to 0.2.0, has one
 * button that opens the What is new page in the guide (the same page the quiet offer opens). Through the
 * real sheet, with the installer's answer as the only fake.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let update: { from: string; to: string; notes: string } | null = null;
vi.mock('../src/desktop/api', () => ({
  useDesktopState: () => ({ data: update ? { last_update: update } : { last_update: null } }),
}));
vi.mock('../src/lib/runtime', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/runtime')>();
  return { ...real, isDesktop: () => true };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve()) } };
});

import { WhatChangedHost } from '../src/desktop/WhatChanged';
import { cancelHelp, useHelp } from '../src/help/store';
import { NEWS_ARTICLE, NEWS_OFFER_ID } from '../src/help/WhatsNewOffer';
import { useUi } from '../src/state/ui';

beforeEach(() => {
  (window as unknown as { __NVX_DESKTOP__: { version: string } }).__NVX_DESKTOP__ = { version: '0.2.0' };
  useHelp.getState().resetHelp();
  cancelHelp();
  useUi.setState({ helpOpen: false, helpArticle: null });
});
afterEach(() => {
  cleanup();
  cancelHelp();
  (window as unknown as { __NVX_DESKTOP__?: unknown }).__NVX_DESKTOP__ = undefined;
});

describe('the What changed sheet for 0.2.0', () => {
  it('offers the page, and the button opens it in the guide and counts the offer as made', async () => {
    update = { from: '0.1.2', to: '0.2.0', notes: 'Notes are files now.' };
    render(<WhatChangedHost />);
    const button = await screen.findByRole('button', { name: 'See what is new' });
    fireEvent.click(button);
    expect(useUi.getState().helpOpen).toBe(true);
    expect(useUi.getState().helpArticle).toBe(NEWS_ARTICLE);
    expect(useHelp.getState().hintsSeen).toContain(NEWS_OFFER_ID);
    expect(useHelp.getState().lastSeenVersion).toBe('0.2.0');
  });

  it('has no such button for another release', async () => {
    update = { from: '0.1.1', to: '0.1.2', notes: 'Fixes.' };
    (window as unknown as { __NVX_DESKTOP__: { version: string } }).__NVX_DESKTOP__ = { version: '0.1.2' };
    render(<WhatChangedHost />);
    expect(await screen.findByRole('button', { name: 'Got it' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'See what is new' })).toBeNull();
    await act(async () => undefined);
  });
});
