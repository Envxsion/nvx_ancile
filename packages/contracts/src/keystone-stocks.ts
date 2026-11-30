/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: company names and tickers in a question
 *  Ref      |  K5b
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say which stocks a question names: "Apple" and
 *           |  "Microsoft", "AAPL vs MSFT", "MSFT.US", "$TSLA". A name
 *           |  that is not in the small built-in map names nothing, so
 *           |  the question goes to a model as it does today instead of
 *           |  a guess being looked up.
 *  How      |  Pure. Names are matched whole and longest first ("bank of
 *           |  america" before "america"). A ticker typed in capitals
 *           |  (two to five letters, `.US` allowed, `BRK.B` and
 *           |  `BRK-B` read as `BRK-B`) is taken as typed, but only when
 *           |  the question is not all capitals, so "COMPARE STOCK
 *           |  PRICE" names nothing. A ticker with another exchange's
 *           |  suffix (`.L`, `.AX`) is refused: the source here is the
 *           |  US lists. The words left over are returned, so the
 *           |  matcher can refuse a question that says something else
 *           |  ("the price of a Tesla Model 3").
 *  Note     |  US companies, priced in dollars. The map is small on
 *           |  purpose: a name is added when someone asks for it.
 * ------------------------------------------------------------------
 */

/** Folded company names (lower case, no punctuation, single spaces) to the ticker a US exchange lists them under. */
export const STOCK_NAMES: Readonly<Record<string, string>> = {
  apple: 'AAPL',
  microsoft: 'MSFT',
  google: 'GOOGL',
  alphabet: 'GOOGL',
  amazon: 'AMZN',
  meta: 'META',
  facebook: 'META',
  'meta platforms': 'META',
  tesla: 'TSLA',
  nvidia: 'NVDA',
  netflix: 'NFLX',
  adobe: 'ADBE',
  intel: 'INTC',
  amd: 'AMD',
  'advanced micro devices': 'AMD',
  oracle: 'ORCL',
  salesforce: 'CRM',
  ibm: 'IBM',
  cisco: 'CSCO',
  qualcomm: 'QCOM',
  broadcom: 'AVGO',
  micron: 'MU',
  'texas instruments': 'TXN',
  'applied materials': 'AMAT',
  asml: 'ASML',
  tsmc: 'TSM',
  'taiwan semiconductor': 'TSM',
  paypal: 'PYPL',
  uber: 'UBER',
  airbnb: 'ABNB',
  spotify: 'SPOT',
  shopify: 'SHOP',
  snowflake: 'SNOW',
  palantir: 'PLTR',
  coinbase: 'COIN',
  zoom: 'ZM',
  atlassian: 'TEAM',
  servicenow: 'NOW',
  workday: 'WDAY',
  intuit: 'INTU',
  datadog: 'DDOG',
  crowdstrike: 'CRWD',
  cloudflare: 'NET',
  snap: 'SNAP',
  snapchat: 'SNAP',
  pinterest: 'PINS',
  reddit: 'RDDT',
  roblox: 'RBLX',
  'electronic arts': 'EA',
  'take two': 'TTWO',
  robinhood: 'HOOD',
  sofi: 'SOFI',
  gamestop: 'GME',
  disney: 'DIS',
  'walt disney': 'DIS',
  nike: 'NKE',
  mcdonalds: 'MCD',
  starbucks: 'SBUX',
  'coca cola': 'KO',
  coke: 'KO',
  pepsi: 'PEP',
  pepsico: 'PEP',
  walmart: 'WMT',
  costco: 'COST',
  'home depot': 'HD',
  lowes: 'LOW',
  jpmorgan: 'JPM',
  'jp morgan': 'JPM',
  'jpmorgan chase': 'JPM',
  'bank of america': 'BAC',
  'wells fargo': 'WFC',
  citigroup: 'C',
  citi: 'C',
  'goldman sachs': 'GS',
  'morgan stanley': 'MS',
  visa: 'V',
  mastercard: 'MA',
  'american express': 'AXP',
  amex: 'AXP',
  blackrock: 'BLK',
  berkshire: 'BRK-B',
  'berkshire hathaway': 'BRK-B',
  'johnson and johnson': 'JNJ',
  'johnson johnson': 'JNJ',
  pfizer: 'PFE',
  moderna: 'MRNA',
  'eli lilly': 'LLY',
  lilly: 'LLY',
  unitedhealth: 'UNH',
  merck: 'MRK',
  abbvie: 'ABBV',
  exxon: 'XOM',
  'exxon mobil': 'XOM',
  exxonmobil: 'XOM',
  chevron: 'CVX',
  boeing: 'BA',
  'lockheed martin': 'LMT',
  caterpillar: 'CAT',
  'general electric': 'GE',
  ford: 'F',
  'general motors': 'GM',
  toyota: 'TM',
  honda: 'HMC',
  rivian: 'RIVN',
  lucid: 'LCID',
  nio: 'NIO',
  'procter and gamble': 'PG',
  'procter gamble': 'PG',
  verizon: 'VZ',
  comcast: 'CMCSA',
  'at and t': 'T',
  att: 'T',
  tmobile: 'TMUS',
  't mobile': 'TMUS',
  alibaba: 'BABA',
  sony: 'SONY',
  // The few tickers people type in lower case.
  aapl: 'AAPL',
  msft: 'MSFT',
  goog: 'GOOGL',
  googl: 'GOOGL',
  amzn: 'AMZN',
  tsla: 'TSLA',
  nvda: 'NVDA',
  nflx: 'NFLX',
  intc: 'INTC',
  jpm: 'JPM',
};

const LONGEST_NAME = 4;

/** Capitalised words that are not tickers, in the questions people type. */
const NOT_TICKERS = new Set(
  (
    'I A AM PM US UK AI OK VS ID IT TV USD AUD EUR GBP CEO CFO IPO ETF PE EPS FAQ UI UX API YTD AND OR THE FOR OF ' +
    'IN ON TO HOW HAS WHAT IS ARE NOT NO ALL ANY ASAP FYI'
  ).split(' '),
);

export interface StockWords {
  /** The tickers named, in the order they were said, once each. */
  tickers: string[];
  /** How many were typed as tickers (capitals, `$`), not named by a company name. */
  typed: number;
  /** The words that named nothing, lower case, in order. */
  left: string[];
}

/** One ticker as typed: `msft.us` is `MSFT`, `brk.b` is `BRK-B`. Null when it is not a US ticker's shape. */
function tickerShape(word: string): string | null {
  const w = word.toUpperCase();
  const m = /^([A-Z]{1,5})(?:[.-]([A-Z]{1,2}))?$/.exec(w);
  if (!m) return null;
  const [, base = '', suffix] = m;
  if (suffix === undefined) return base;
  if (suffix === 'US') return base;
  return suffix.length === 1 ? `${base}-${suffix}` : null;
}

/** Which stocks a question names, and what else it says. Null when it names none. Never throws. */
export function readStockWords(text: string): StockWords | null {
  const t = text.trim();
  if (!t || t.length > 200) return null;
  const words = t
    .replace(/[?!,;:()"“”]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[.']+|[.']+$/g, ''))
    .filter(Boolean);
  if (!words.length || words.length > 30) return null;
  const hasLower = /[a-z]/.test(t);
  const tickers: string[] = [];
  const left: string[] = [];
  let typed = 0;
  const take = (ticker: string, byTicker: boolean) => {
    if (!tickers.includes(ticker)) tickers.push(ticker);
    if (byTicker) typed++;
  };
  const fold = (w: string) =>
    w
      .toLowerCase()
      .replace(/['’]s$/, '')
      .replace(/['’]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '');
  for (let i = 0; i < words.length; ) {
    const raw = words[i] as string;
    // A name of up to four words, longest first. "&" is read as "and".
    let used = 0;
    for (let n = Math.min(LONGEST_NAME, words.length - i); n >= 1 && !used; n--) {
      const key = words
        .slice(i, i + n)
        .map((w) => (w === '&' ? 'and' : fold(w)))
        .filter(Boolean)
        .join(' ');
      const hit = key ? STOCK_NAMES[key] : undefined;
      if (hit) {
        // "AAPL" and "IBM" are names in the map too, but they are tickers when typed as one.
        take(hit, n === 1 && raw.replace(/^\$/, '') === hit);
        used = n;
      }
    }
    if (used) {
      i += used;
      continue;
    }
    // A cashtag ($TSLA) is a ticker in any case; a bare ticker only in capitals, in a question that has lower case.
    const cash = raw.startsWith('$');
    const bare = cash ? raw.slice(1) : raw;
    const shape = tickerShape(bare);
    const capitals = bare === bare.toUpperCase() && /^[A-Z]/.test(bare);
    if (
      shape &&
      (cash || (hasLower && capitals && bare.length >= 2 && !NOT_TICKERS.has(bare.toUpperCase())))
    ) {
      take(shape, true);
    } else if (!cash && /^[A-Z]{2,5}[.-][A-Z]{1,4}$/.test(bare) && !shape && hasLower) {
      // `BP.L`: another exchange. Not ours: say nothing is named, so no model-less guess is made.
      return null;
    } else {
      const f = fold(raw);
      if (f) left.push(f);
    }
    i++;
  }
  return tickers.length ? { tickers, typed, left } : null;
}
