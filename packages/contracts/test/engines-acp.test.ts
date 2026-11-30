import { describe, expect, it } from 'vitest';
import {
  AcceptEngineTermsRequest,
  acpEngineOf,
  acpModelOf,
  ENGINE_CARD_STATES,
  EngineCapabilityRecord,
  EngineCard,
  isAcpModel,
  TERMS_VERDICTS,
} from '../src/engines';
import { LedgerEngine } from '../src/runs';

const capabilities = {
  permissions: 'ancile_gate_and_engine',
  files_via_ancile: true,
  terminal_via_ancile: true,
  images: false,
  resumes_sessions: false,
  reports_usage: false,
  data_leaves_machine: true,
};

const card = {
  id: 'deepseek',
  name: 'DeepSeek Harness',
  maker: 'DeepSeek',
  transport: 'acp',
  version_pin: '0.2.2-rc.1',
  installed: true,
  installed_version: '0.2.2-rc.1',
  requires_node: '>=24.9.0',
  install: {
    method: 'npm',
    package: '@deepseek-ai/dsh',
    command: ['dsh', '--profile', 'acp'],
    docs_url: 'https://x.test',
    integrity_checked: true,
  },
  sign_in: 'unknown',
  terms: { verdict: 'allowed', words: null, source_url: null, accepted: false },
  capabilities,
  state: 'ready',
  reason: null,
  model_id: 'acp/deepseek',
};

describe('engine cards (EH1a)', () => {
  it('accepts a card, and every state and verdict the cockpit draws', () => {
    expect(EngineCard.safeParse(card).success).toBe(true);
    for (const state of ENGINE_CARD_STATES)
      expect(EngineCard.safeParse({ ...card, state }).success, state).toBe(true);
    for (const verdict of TERMS_VERDICTS)
      expect(EngineCard.safeParse({ ...card, terms: { ...card.terms, verdict } }).success, verdict).toBe(
        true,
      );
  });

  it('refuses a card that makes an engine something it is not', () => {
    expect(EngineCard.safeParse({ ...card, id: 'Bad Id' }).success).toBe(false);
    expect(EngineCard.safeParse({ ...card, state: 'bypass' }).success).toBe(false);
    expect(EngineCard.safeParse({ ...card, transport: 'smoke-signals' }).success).toBe(false);
  });

  it('keeps the capability record closed: nothing extra can be declared', () => {
    expect(EngineCapabilityRecord.safeParse(capabilities).success).toBe(true);
    expect(EngineCapabilityRecord.safeParse({ ...capabilities, bypass_permissions: true }).success).toBe(
      false,
    );
    expect(EngineCapabilityRecord.safeParse({ ...capabilities, permissions: 'engine_only' }).success).toBe(
      false,
    );
  });

  it('takes "Use anyway" only with an explicit yes', () => {
    expect(AcceptEngineTermsRequest.safeParse({ accept: true }).success).toBe(true);
    expect(AcceptEngineTermsRequest.safeParse({ accept: false }).success).toBe(false);
    expect(AcceptEngineTermsRequest.safeParse({}).success).toBe(false);
  });

  it('names an engine in a model id and in the ledger', () => {
    expect(isAcpModel('acp/deepseek')).toBe(true);
    expect(acpEngineOf('acp/deepseek:fast')).toBe('deepseek');
    expect(acpModelOf('acp/deepseek:fast')).toBe('fast');
    expect(LedgerEngine.safeParse('acp:deepseek').success).toBe(true);
    expect(LedgerEngine.safeParse('acp:').success).toBe(false);
  });
});
