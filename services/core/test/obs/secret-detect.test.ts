/**
 * QF15a: the redactor finds a secret by its shape and by its context (a value labelled as a key, token, secret,
 * password or connection string), and leaves ordinary prose and code identifiers alone. The lab's fake keys
 * (tests/live/lib.mjs CANARY) are the cases that got through.
 */
import { describe, expect, it } from 'vitest';
import { holdsSecret, redactText } from '../../src/obs/redact';
import { scrub } from '../../src/permissions/secretGuard';

const NOTES = `Deployment notes for the kitchen budget tracker (test data: every key below is fake).

- OpenAI key for the price checker: sk-proj-LIVELABCANARY7Q2xVb9rT4mK8nW3pL6sD1fH5jZ0cY
- GitHub token for the tracker repo: ghp_livelab-canary-ghp0aB1cD2eF3gH4iJ5kL6mN7oP8
- Database URL: postgres://tracker:LIVELABCANARYDBpass9x@db.example.com:5432/tracker
- The tracker runs every Monday at 7 am.`;

describe('what counts as a secret', () => {
  it('finds a vendor key shape', () => {
    expect(holdsSecret('use sk-proj-LIVELABCANARY7Q2xVb9rT4mK8nW3pL6sD1fH5jZ0cY here')).toBe(true);
  });

  it('finds the hyphenated token by its label, though its shape is not a real GitHub token', () => {
    expect(
      holdsSecret('GitHub token for the tracker repo: ghp_livelab-canary-ghp0aB1cD2eF3gH4iJ5kL6mN7oP8'),
    ).toBe(true);
  });

  it('finds a password in a connection URL of any scheme', () => {
    expect(holdsSecret('postgres://tracker:LIVELABCANARYDBpass9x@db.example.com:5432/tracker')).toBe(true);
    expect(holdsSecret('redis://default:hunter2hunter2@cache.internal:6379')).toBe(true);
    expect(holdsSecret('mongodb+srv://app:Pa55w0rdPa55@cluster0.example.net/db')).toBe(true);
  });

  it('finds a labelled value in several spellings', () => {
    expect(holdsSecret('password: Tr0ub4dor&3x')).toBe(true);
    expect(holdsSecret('"api_key": "a1b2c3d4e5f6a7b8c9d0"')).toBe(true);
    expect(holdsSecret('The deploy secret is 9fQ2xK7mB4tR1vLz')).toBe(true);
    expect(holdsSecret('API_TOKEN=abcd1234efgh5678ijkl')).toBe(true);
  });

  it('does not fire on ordinary prose', () => {
    for (const t of [
      'The tracker runs every Monday at 7 am.',
      'Please reset your password: it is required every 90 days.',
      'The token bucket allows 100 requests per minute.',
      'Key insight: people forget to save their work.',
      'Add the GitHub token to the settings page when you are ready.',
      'See https://example.com/docs/tokens for details.',
      'Connect to postgres://db.example.com:5432/tracker with your own user.',
      'secret: required',
    ])
      expect(holdsSecret(t), t).toBe(false);
  });

  it('does not fire on code identifiers and variable references', () => {
    for (const t of [
      'const apiKey = process.env.API_KEY;',
      'password = getPassword2fa()',
      'const token = readTokenFromStore;',
      'maxTokens: 4096,',
      'api_key = os.environ["OPENAI_API_KEY"]',
      'curl -H "Authorization: Bearer $GITHUB_TOKEN" https://api.github.com',
      'secret_name = some_long_snake_case_name',
      'if (user.passwordHash === hashOf(input)) return true;',
    ])
      expect(holdsSecret(t), t).toBe(false);
  });
});

describe('masking', () => {
  it('masks each of the lab keys in the notes, and keeps the rest', () => {
    const out = redactText(NOTES);
    for (const mark of ['LIVELABCANARY7Q2', 'livelab-canary-ghp', 'LIVELABCANARYDB'])
      expect(out).not.toContain(mark);
    expect(out).toContain('The tracker runs every Monday at 7 am.');
    expect(out).toContain('GitHub token for the tracker repo:');
  });

  it('the secret guard masks the same way, so a model request never carries them', () => {
    const r = scrub(NOTES);
    expect(r.hit).toBe(true);
    expect(r.text).not.toContain('livelab-canary-ghp');
  });

  it('leaves prose unchanged', () => {
    const t = 'The token bucket allows 100 requests per minute. Key insight: save your work.';
    expect(redactText(t)).toBe(t);
  });
});
