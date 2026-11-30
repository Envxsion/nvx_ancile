/**
 * "Where does this send prompts?" for a server you add (SR4 privacy): the question is asked under
 * the address, the cloud is preselected, the answer goes to Core as `sends_prompts`, and what Core
 * says is local is shown, never guessed from the address.
 */

import type { ModelInfo } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { ...real.api, get: vi.fn(), post: vi.fn(), patch: vi.fn() } };
});

import { api } from '../src/lib/api';
import { toModelView } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import { AddModelDialog, useAddModel } from '../src/models/AddModel';
import { modelPatch } from '../src/models/EditModel';
import { SendsPromptsField } from '../src/models/SendsPromptsField';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useAddModel.getState().hide();
});

const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const info = (over: Partial<ModelInfo> = {}): ModelInfo =>
  ({
    id: 'endpoint-127-0-0-1-4000/gpt-5',
    display_name: 'gpt-5',
    provider: 'endpoint-127-0-0-1-4000',
    provider_model: 'gpt-5',
    family: 'gpt',
    via: 'direct',
    context_window: 32000,
    max_output: 4096,
    capabilities: ['tools'],
    price: { input_per_mtok: 0, output_per_mtok: 0 },
    status: 'ready',
    billing: { kind: 'key', payer: 'endpoint-127-0-0-1-4000' },
    secret: null,
    offline: false,
    custom: true,
    base_url: 'http://127.0.0.1:4000/v1',
    ...over,
  }) as ModelInfo;

describe('the question', () => {
  it('offers the two answers with the cloud chosen, in plain words', () => {
    const onChange = vi.fn();
    wrap(<SendsPromptsField value="cloud" onChange={onChange} />);
    expect(screen.getByText('Where does this send prompts?')).toBeTruthy();
    const cloud = screen.getByRole('radio', { name: 'A cloud service' }) as HTMLInputElement;
    const here = screen.getByRole('radio', { name: 'Only this computer or my network' }) as HTMLInputElement;
    expect(cloud.checked).toBe(true);
    expect(here.checked).toBe(false);
    fireEvent.click(here);
    expect(onChange).toHaveBeenCalledWith('this_network');
  });

  it('is asked when a server is added, and a server is added as a cloud service unless the person says otherwise', async () => {
    vi.mocked(api.post).mockImplementation(async (path: string) => {
      if (path === '/models') return info({ sends_prompts: 'cloud', local: false });
      return { items: [] };
    });
    useAddModel.getState().show('server');
    wrap(<AddModelDialog />);
    fireEvent.change(screen.getByPlaceholderText('https://abc123-8000.proxy.runpod.net/v1'), {
      target: { value: 'http://127.0.0.1:4000/v1' },
    });
    expect((screen.getByRole('radio', { name: 'A cloud service' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByLabelText('Model id'), { target: { value: 'gpt-5' } });
    fireEvent.submit(screen.getByLabelText('Model id').closest('form') as HTMLFormElement);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/models',
        expect.objectContaining({
          source: 'openai-compatible',
          base_url: 'http://127.0.0.1:4000/v1',
          sends_prompts: 'cloud',
        }),
      ),
    );
  });

  it('sends this_network when the person chooses it', async () => {
    vi.mocked(api.post).mockImplementation(async (path: string) => {
      if (path === '/models') return info({ sends_prompts: 'this_network', local: true });
      return { items: [] };
    });
    useAddModel.getState().show('server');
    wrap(<AddModelDialog />);
    fireEvent.change(screen.getByPlaceholderText('https://abc123-8000.proxy.runpod.net/v1'), {
      target: { value: 'http://192.168.1.20:1234/v1' },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Only this computer or my network' }));
    fireEvent.change(screen.getByLabelText('Model id'), { target: { value: 'qwen' } });
    fireEvent.submit(screen.getByLabelText('Model id').closest('form') as HTMLFormElement);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/models',
        expect.objectContaining({ sends_prompts: 'this_network' }),
      ),
    );
  });
});

describe('editing a server', () => {
  const view = toModelView(info());
  const same = {
    name: 'gpt-5',
    context: '32000',
    enabled: true,
    hue: null,
    baseUrl: 'http://127.0.0.1:4000/v1',
    keyName: '',
    newKey: '',
  };

  it('reads a server saved before the question existed as a cloud service, and sends nothing for it', () => {
    expect(view.sendsPrompts).toBeUndefined();
    expect(modelPatch(view, { ...same, sends: 'cloud' })).toEqual({});
  });

  it('sends the answer only when it changed', () => {
    expect(modelPatch(view, { ...same, sends: 'this_network' })).toEqual({ sends_prompts: 'this_network' });
    const marked = toModelView(info({ sends_prompts: 'this_network', local: true }));
    expect(modelPatch(marked, { ...same, sends: 'this_network' })).toEqual({});
    expect(modelPatch(marked, { ...same, sends: 'cloud' })).toEqual({ sends_prompts: 'cloud' });
  });

  it('never sends it for a model from models.yaml', () => {
    const config = toModelView(info({ custom: undefined, base_url: null }));
    expect(modelPatch(config, { ...same, sends: 'this_network' })).toEqual({});
  });
});

describe('what the Cockpit shows as local', () => {
  it("is Core's verdict, not a guess from the address", () => {
    // A relay at a loopback address: the old Cockpit rule called this local.
    expect(toModelView(info({ local: false })).local).toBe(false);
    expect(toModelView(info({ local: true, sends_prompts: 'this_network' })).local).toBe(true);
    // A payload with no verdict falls back to the kinds that are always local, never to an address.
    expect(toModelView(info()).local).toBe(false);
    expect(toModelView(info({ provider: 'ollama', base_url: null })).local).toBe(true);
  });
});
