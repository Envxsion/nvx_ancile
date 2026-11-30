/**
 * The bar's web plan (keystone/web.ts webFor) and a model whose own search does not mix with
 * other tools (Gemini 2.x, native-search.ts `mixesWithTools: false`). The bar always sends its own tools (the
 * lookups, the guide, workspace search, the card tool), and the installed @ai-sdk/google 2.0.101 drops every
 * function tool when a provider tool is present on a Gemini 2.x model (dist/index.js:948-956, "Falling back to
 * provider-defined tools only"). The chat turn's planner checks this (conductor/native-web.ts:116); so does the bar.
 */
import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { nativeSearchOf } from '../../src/gateway/native-search';
import { type WebLayer, webFor } from '../../src/keystone/web';

const flash: ModelConfig = {
  id: 'google/gemini-2.5-flash',
  provider: 'google',
  provider_model: 'gemini-2.5-flash',
  display_name: 'Gemini 2.5 Flash',
  via: 'direct',
  family: 'gemini',
  context_window: 1_000_000,
  max_output: 8_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 0.3, output_per_mtok: 2.5 },
  enabled: true,
};

describe('the bar on a model whose own search cannot be combined with tools', () => {
  it('keeps NVX Ancile’s web tools instead of the model’s own search, so its lookups and cards still reach the model', () => {
    expect(nativeSearchOf(flash)?.mixesWithTools).toBe(false);
    const layer = {} as WebLayer;
    const access = webFor(flash, layer, { mode: 'native', private: false });
    // The bar's request always has function tools, so the native branch must not be chosen for this model.
    expect(access && 'native' in access).toBe(false);
  });
});
