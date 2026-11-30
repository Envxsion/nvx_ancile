/**
 * ------------------------------------------------------------------
 *  Title    |  PX3: a view names a model as a person reads it
 *  Ref      |  roadmap DI1 · PX3 item 2
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A chart or headline shows "GLM 5.3 Flash" and "Claude
 *           |  Opus 5.5", never the raw id: the catalogue's display
 *           |  name, and a tidied id only where the catalogue has none.
 * ------------------------------------------------------------------
 */

import { afterEach, describe, expect, it } from 'vitest';
import { modelDisplayName, setModelNames, tidyModelId } from '../../src/surfaces/views/names';
import { modelName } from '../../src/surfaces/views/usage';

afterEach(() => setModelNames(null));

describe('a model id as words', () => {
  it('tidies an id the catalogue does not know', () => {
    expect(tidyModelId('claude-opus-5-5')).toBe('Claude Opus 5.5');
    expect(tidyModelId('z-ai__glm-5.3-flash')).toBe('GLM 5.3 Flash');
    expect(tidyModelId('deepseek__deepseek-v4-flash')).toBe('Deepseek V4 Flash');
    expect(tidyModelId('claude-code/claude-sonnet-4-5-20250929')).toBe('Claude Sonnet 4.5');
    expect(tidyModelId('openai/gpt-5')).toBe('GPT 5');
  });

  it('prefers the catalogue name, and ignores one that is only the id again', () => {
    setModelNames((id) =>
      id === 'z-ai__glm-5.3-flash' ? 'GLM 5.3 Flash (Z.ai)' : id === 'claude-opus-5-5' ? id : null,
    );
    expect(modelDisplayName('z-ai__glm-5.3-flash')).toBe('GLM 5.3 Flash (Z.ai)');
    expect(modelDisplayName('claude-opus-5-5')).toBe('Claude Opus 5.5');
    expect(modelDisplayName(null)).toBe('Unknown model');
  });

  it('is what the usage views call a row', () => {
    setModelNames((id) => (id === 'claude-opus-5-5' ? 'Claude Opus 5.5' : null));
    const row = { model_id: 'claude-code/claude-opus-5-5' } as Parameters<typeof modelName>[0];
    expect(modelName(row)).toBe('Claude Opus 5.5');
  });
});
