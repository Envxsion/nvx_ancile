/**
 * ------------------------------------------------------------------
 *  Title    |  Redaction: the one secret detector
 *  Ref      |  DESIGN.md §5.8, §5.11, §11.3 · security review 16 Nov,
 *           |  A11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keys, tokens and passwords never reach a log line, an
 *           |  error body or "copy debug info", and a call that
 *           |  carries one asks. One table of shapes and one label
 *           |  rule serve both, so what is masked and what is asked
 *           |  about never disagree.
 *  How      |  TEXT_PATTERNS are vendor and protocol shapes (OpenAI,
 *           |  Anthropic, Google, GitHub, GitLab, AWS, Slack, Stripe,
 *           |  npm, JWTs, PEM blocks, Bearer and Basic, a password in
 *           |  a URL, …). The label rule masks a value a nearby word
 *           |  calls a key, token, secret or password, with or without
 *           |  a separator before the word (`DB_PASSWORD=`,
 *           |  `DBPASSWORD=`, `APIKEY:`), when the value looks like a
 *           |  credential and not a word, a path or a reference.
 *           |  redact() walks structured data: a secret-shaped key name
 *           |  masks its value; past depth 8 the subtree is masked.
 *  Note     |  redactToolText keeps the narrow rule (shapes only), so a
 *           |  model that reads a file is not handed a mask to write
 *           |  back. The flows Redact node, exports and recorded pages
 *           |  call these same functions.
 * ------------------------------------------------------------------
 */

/* ---- key names in structured data ---------------------------------------------------- */

/** Names whose value is a secret, whatever its shape: headers, snake and kebab case. */
const SECRET_KEYS =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-access-token|password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|private[_-]?key|client[_-]?secret|auth[_-]?token|.*[_-](key|keys|token|tokens|secret|secrets|password|passwd|passphrase|credentials?))$/i;
/** Camel case: `clientSecret`, `authToken`, `dbPassword`, `apiKey`, `sessionToken`. */
const SECRET_KEYS_CAMEL = /^[a-z][A-Za-z0-9]*(Key|Token|Secret|Password|Passwd|Passphrase|Credentials?)$/;

export const isSecretKey = (name: string): boolean => SECRET_KEYS.test(name) || SECRET_KEYS_CAMEL.test(name);

/* ---- shapes in free text ------------------------------------------------------------- */

/** [shape, replacement]: the replacement keeps a recognisable prefix and ends in the mask. */
const TEXT_PATTERNS: [RegExp, string][] = [
  // CR1: the key a monthly-credit Claude Code session runs with, as it would read in an environment dump.
  [/\b(ANTHROPIC_(?:API_KEY|AUTH_TOKEN))\s*[=:]\s*\S+/g, '$1=…'],
  // A PEM private key block, closed or cut off.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    '-----BEGIN PRIVATE KEY-----…',
  ],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, 'sk-ant-…'],
  [/\bsk-(proj-|or-)?[A-Za-z0-9_-]{16,}/g, 'sk-…'],
  // Stripe: secret, restricted and webhook keys.
  [/\b(?:[sr]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/g, 'sk_…'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza…'],
  // Google OAuth access tokens.
  [/\bya29\.[A-Za-z0-9_-]{20,}/g, 'ya29.…'],
  [/\brpa_[A-Za-z0-9]{16,}/g, 'rpa_…'],
  [/\bhf_[A-Za-z0-9]{20,}/g, 'hf_…'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, 'gh…'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, 'glpat-…'],
  [/\bnpm_[A-Za-z0-9]{20,}/g, 'npm_…'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA…'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, 'xox…'],
  [/\bxai-[A-Za-z0-9]{20,}/g, 'xai-…'],
  [/\bgsk_[A-Za-z0-9]{20,}/g, 'gsk_…'],
  [/\bpplx-[A-Za-z0-9]{20,}/g, 'pplx-…'],
  [/\br8_[A-Za-z0-9]{20,}/g, 'r8_…'],
  [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, 'SG.…'],
  // A JWT: three base64url parts, the first two JSON objects.
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, 'eyJ…'],
  // Discord bot tokens and Telegram bot tokens.
  [/\b[MN][A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,7}\.[A-Za-z0-9_-]{25,}/g, 'M…'],
  [/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g, 'bot…'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer …'],
  // QF15f: HTTP Basic carries user:password in base64.
  [/\b(Authorization\s*[:=]\s*["']?Basic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1…'],
  // A password inside a connection URL, whatever the scheme (postgres, redis, mongodb+srv, amqp, https with a user).
  [/\b([a-z][a-z0-9+.-]{1,20}:\/\/[^:\s/@]+:)[^@\s/]{3,}@/gi, '$1…@'],
  [/\bNVX-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}\b/g, 'NVX-…'],
];

/* ---- a labelled value ---------------------------------------------------------------- */

/*
 * QF15a: a value that a nearby label calls a key, token, secret, password or connection string is a secret
 * whatever shape it has (the lab's "GitHub token ...: ghp_livelab-canary-..." has hyphens, so no vendor shape
 * matches it). The label comes first, then up to 60 characters on the same line, then ":", "=" or "is", then
 * the value. The value must look like a credential and not like a word or a code identifier: long enough, a
 * letter and a digit (or a symbol), not a variable reference, not camelCase or snake_case words, and not the
 * start of a call.
 *
 * GH1b (A11): the label may also be glued to a prefix with no separator (`DBPASSWORD`, `MYTOKEN`, `APIKEY`),
 * and a password's value may hold any symbol (`Fake@Pass!2345`).
 */
const LABEL =
  /(?:api[ _-]?keys?|access[ _-]?keys?|secret[ _-]?keys?|private[ _-]?keys?|keys?|tokens?|secrets?|passwords?|passwd|pwd|pass|passphrases?|credentials?|connection[ _-]?strings?|auth(?:orization)?)/
    .source;
/** A label glued to a word: the word first, then a label that is not just `key` (so `monkey=` is not one). */
const GLUED_LABEL =
  /(?:[A-Za-z0-9]{1,30}?(?:passwords?|passwd|secrets?|tokens?|apikeys?|accesskeys?|privatekeys?|authtoken))/
    .source;
/** The value: any symbol but a quote or a bracket, and never the start of a call or an index. */
const VALUE = String.raw`([A-Za-z0-9][^\s'"${'`'}()\[\]{}]{6,})(?![\w(\[])`;
const SEP = String.raw`([^\n:=]{0,60}?["'${'`'}]?\s*(?::|=|\bis\b)\s*["'${'`'}]?)`;
const CONTEXT = new RegExp(`(?<![A-Za-z0-9])(${LABEL}|${GLUED_LABEL})(?![A-Za-z0-9])${SEP}${VALUE}`, 'gi');
const PASSWORD_LABEL = /(?:passwords?|passwd|pwd|pass|passphrases?)$|^secret$/i;
const REFERENCE =
  /^(?:process\.|os\.|env\.|import\.|config\.|settings\.|self\.|this\.|args\.|params\.|getenv|environ)/i;
const WORDS_CAMEL = /^[a-z]+(?:[A-Z][a-z0-9]*)+$/;
const WORDS_SNAKE = /^[A-Za-z]+(?:[_-][A-Za-z]+)+$/;
/** Punctuation that closed the value in prose: a comma, a full stop, a bracket. */
const TRAIL = /[,;.)\]}>]+$/;

/** Does this labelled value look like a credential and not a word, an identifier or a reference? */
function credentialLike(label: string, value: string): boolean {
  if (REFERENCE.test(value) || value.includes('..')) return false;
  if (/^[*•●xX#]+$/.test(value)) return false; // already a mask
  const isPassword = PASSWORD_LABEL.test(label);
  const min = isPassword ? 8 : 12;
  if (value.length < min) return false;
  if (WORDS_CAMEL.test(value) || WORDS_SNAKE.test(value)) return false;
  const letter = /[A-Za-z]/.test(value);
  const digit = /\d/.test(value);
  // QF15h: a password-type label (password, passwd, pwd, pass, secret) never gets the words or paths exemption:
  // a word plus digits ("Sunshine12") is exactly what people use.
  if (!isPassword) {
    // A path (two or more "/", or a file extension) is a location, not a credential; so is a URL.
    if ((value.match(/\//g)?.length ?? 0) >= 2 || /\.[A-Za-z][A-Za-z0-9]{1,4}$/.test(value)) return false;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false;
    // QF15f: names (`ancile_theme_v2`, `embeddings_v3_large`) are not credentials: two or more parts, every one a
    // word, or a word with up to two digits.
    const parts = value.split(/[_.\-/]/).filter(Boolean);
    const allWords = parts.every((p) => /^(?:[A-Za-z]+\d{0,2}|v?\d{1,2})$/i.test(p));
    if (allWords && parts.length >= 2) return false;
    // Digits alone (a count, an id) are not a key.
    if (!letter) return false;
  }
  const symbol = /[^A-Za-z0-9]/.test(value);
  return letter && (digit || (symbol && /[a-z]/.test(value) && /[A-Z]/.test(value) && value.length >= 20));
}

/** Where the last label word (key, token, secret, password and so on) starts in this text; -1 if none. */
export function lastLabelIndex(text: string): number {
  const re = new RegExp(`(?<![A-Za-z0-9])(?:${LABEL}|${GLUED_LABEL}|bearer|basic)(?![A-Za-z0-9])`, 'gi');
  let at = -1;
  for (let m = re.exec(text); m; m = re.exec(text)) at = m.index;
  return at;
}

function maskContext(text: string, mask = '…'): string {
  return text.replace(CONTEXT, (all, label: string, mid: string, value: string) => {
    const trail = TRAIL.exec(value)?.[0] ?? '';
    const core = trail ? value.slice(0, -trail.length) : value;
    return credentialLike(label, core) ? `${label}${mid}${mask}${trail}` : all;
  });
}

// TODO(phase-3): a key split across two tool arguments or two file chunks is not seen by shape. Joining the
// arguments of one call before the check is cheap; chunks of a file read in pieces need the read to be whole.

/* ---- known values -------------------------------------------------------------------- */

/** Secrets this process holds (the local API key): removed from any text by value, whatever its shape. */
const KNOWN_SECRETS = new Set<string>();

export function registerSecret(value: string): void {
  if (value.length >= 12) KNOWN_SECRETS.add(value);
}

/** The values registered so far (SC3a: the secret guard scans a request or a call for them). Never log this. */
export function knownSecrets(): readonly string[] {
  return [...KNOWN_SECRETS];
}

/** Test seam: forget every registered value. */
export function forgetSecrets(): void {
  KNOWN_SECRETS.clear();
}

/* ---- the public functions ------------------------------------------------------------ */

function maskShapes(text: string, mask?: string): string {
  let out = text;
  for (const secret of KNOWN_SECRETS) if (out.includes(secret)) out = out.split(secret).join(mask ?? '…');
  for (const [re, repl] of TEXT_PATTERNS)
    out = out.replace(re, mask === undefined ? repl : repl.replace('…', mask));
  return out;
}

/**
 * Mask every secret in free text: known values, vendor and protocol shapes, and labelled values. `mask` is
 * what a masked span becomes ("…" by default; the flows Redact node writes "[SECRET]").
 */
export function redactText(text: string, mask?: string): string {
  return maskContext(maskShapes(text, mask), mask);
}

/**
 * QF15f: the narrow rule for what a tool returned (security review 3). Vendor shapes, URL passwords, Basic and
 * Bearer credentials and known values only. A label is not enough here: masking `STORAGE_KEY = "..."` in a file
 * a model reads would make it write the mask back. The label rule stays for asks and for what leaves.
 */
export function redactToolText(text: string): string {
  return maskShapes(text);
}

/**
 * Does this text hold a secret: a known shape, a password in a URL, or a labelled value? The same detector
 * redactText masks with, so what is asked about and what is masked never disagree. Stored values
 * (registerSecret) are the secret guard's business.
 */
export function holdsSecret(text: string): boolean {
  if (!text) return false;
  for (const [re] of TEXT_PATTERNS) if (text.search(re) >= 0) return true;
  return maskContext(text) !== text;
}

/** Keep a tail a person can tell the key by: at most four characters, and fewer than a quarter of a short one. */
export function maskSecret(value: string): string {
  const keep = Math.min(4, Math.floor(value.length / 4));
  return keep === 0 ? '…' : `…${value.slice(-keep)}`;
}

/** Structured data: a secret-shaped key masks its value; strings are read by shape; past depth 8 the subtree is masked. */
export function redact<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return redactText(value) as T;
  if (depth > 8) return (value && typeof value === 'object' ? '…' : value) as T;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1)) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSecretKey(k) && typeof v === 'string' ? maskSecret(v) : redact(v, depth + 1);
    }
    return out as T;
  }
  return value;
}
