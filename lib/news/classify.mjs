// Sorts a story: which topics it is about, which coins it names, how it sounds (tone) and how much it may matter (impact).
//
// Everything here is plain word-matching against lists written out below. No model, no guessing: the same words always
// give the same answer, and each answer can be traced to the words that caused it. It is a rough sorting, not a measurement.

export const TOPICS = [
  { id: 'regulation', label: 'Regulation' },
  { id: 'macro', label: 'Central banks and macro data' },
  { id: 'etf', label: 'ETFs and institutions' },
  { id: 'hacks', label: 'Hacks and exploits' },
  { id: 'exchange', label: 'Exchange trouble' },
  { id: 'stablecoins', label: 'Stablecoins' },
  { id: 'upgrades', label: 'Protocol upgrades' },
  { id: 'legal', label: 'Legal and enforcement' },
  { id: 'geopolitics', label: 'Geopolitics' },
  { id: 'markets', label: 'Market moves' },
  { id: 'solana', label: 'Solana' },
  { id: 'ethereum', label: 'Ethereum' },
  { id: 'bitcoin', label: 'Bitcoin' },
  { id: 'robinhood', label: 'Robinhood' },
];
export const TOPIC_IDS = TOPICS.map((t) => t.id);

// Words and phrases per topic (any case). A topic is given when the title holds one of them, or the description holds two.
const WORDS = {
  regulation: ['regulat(?:ion|ions|or|ors|ory|e|es|ed|ing)', 'rulemaking', 'proposed rules?', 'final rules?', 'legislation', 'lawmakers?', 'congress(?:ional)?', 'senat(?:e|or|ors)',
    'house committee', '(?:crypto|stablecoin|market structure) bill', 'securities and exchange commission', 'commodity futures trading commission', 'licen[sc](?:e|es|ed|ing)',
    'compliance', 'no-action letter', 'executive order', 'regulatory framework', 'guidance', 'tax(?:es|ation)?', 'bans?', 'banned', 'clarity act', 'genius act', 'oversight',
    'supervis(?:ion|ory|ors?)', 'policy ?makers?', 'comment period', 'registration', 'watchdog', 'financial conduct authority', 'central bank digital currenc(?:y|ies)'],
  macro: ['federal reserve', 'the fed', 'fomc', 'rate (?:cuts?|hikes?|decisions?|increases?|rises?)', '(?:cuts?|hikes?|raises?|holds?|lowers?) (?:interest )?rates', 'interest rates?',
    'basis points?', 'inflation', 'consumer prices?', 'consumer price index', 'jobs report', 'payrolls?', 'unemployment', 'jobless claims', 'gross domestic product', 'recession',
    'central bank(?:s|ers?)?', 'european central bank', 'bank of england', 'bank of japan', 'treasury yields?', 'bond yields?', 'yield curve', 'quantitative (?:easing|tightening)',
    'balance sheet', 'monetary policy', 'economic data', 'retail sales', 'producer prices?', 'beige book', 'dollar index', 'debt ceiling', 'government shutdown', 'stagflation',
    'soft landing', 'economic outlook', 'labor market', 'labour market', 'money supply', 'liquidity injection'],
  etf: ['etfs?', 'etps?', 'exchange-traded', 'blackrock', 'fidelity', 'grayscale', 'vaneck', '21shares', 'bitwise', 'ark invest', 'inflows?', 'outflows?', 'institutional(?: investors?)?',
    'treasury compan(?:y|ies)', 'corporate treasur(?:y|ies)', 'microstrategy', '(?:hedge|pension|sovereign wealth) funds?', 'asset managers?', 'custod(?:y|ian|ians)', 'jpmorgan',
    'goldman sachs', 'morgan stanley', 'citigroup', 'bank of america', 'wells fargo', 'standard chartered', 'franklin templeton', 'invesco', 'wisdomtree', 'charles schwab',
    'vanguard', 'state street', 'bny mellon', 'family offices?', 'tokeni[sz]ed (?:funds?|stocks?|treasur(?:y|ies)|assets?)'],
  hacks: ['hack(?:s|ed|er|ers|ing)?', 'exploit(?:s|ed|er|ers)?', 'stolen', 'thef?ts?', 'drain(?:ed|er|ers|s)?', 'breach(?:es|ed)?', 'attack(?:er|ers|ed|s)?', 'vulnerabilit(?:y|ies)',
    'phishing', 'rug ?pulls?', 'ransomware', 'private keys? (?:leak|leaked|compromise|compromised|stolen)', 'compromised', 'flash loan', 'security incident', 'malware', 'lazarus',
    'post-?mortem', 'zero-day', 'heist', 'unauthori[sz]ed (?:access|transactions?|withdrawals?)', 'bad debt', 'oracle manipulation'],
  exchange: ['(?:halt|halts|halted|pause|pauses|paused|suspend|suspends|suspended|freeze|freezes|froze|frozen) (?:all )?(?:customer |user )?(?:withdrawals?|trading|deposits?)',
    'withdrawals? (?:halt|halted|paused?|suspended|frozen|delay|delays|delayed)', 'outages?', 'downtime', 'degraded (?:performance|service)', 'insolven(?:t|cy)', 'bankrupt(?:cy)?',
    'chapter 11', 'delist(?:s|ed|ing)?', 'proof of reserves', 'bank run', 'trading halt(?:ed|s)?', 'liquidity crisis', 'service disruption', 'goes dark', 'went down', 'is down',
    'unable to (?:withdraw|log in|trade)', 'matching engine'],
  stablecoins: ['stablecoins?', 'tether', 'usdt', 'usdc', 'usd coin', 'usde', 'ethena', 'pyusd', 'paypal usd', 'fdusd', 'rlusd', 'usd1', 'de-?peg(?:s|ged|ging)?', 'lost its peg', 'loses its peg',
    'cbdcs?', 'digital (?:dollar|euro|pound|yuan)', 'tokeni[sz]ed deposits?', 'dollar-backed', 'reserve attestation'],
  upgrades: ['upgrad(?:e|es|ed|ing)', 'hard fork', 'soft fork', 'mainnet', 'testnet', 'eip-?\\d+', 'bip-?\\d+', 'simd-?\\d+', 'client release', 'validators?', 'consensus (?:change|bug|client|layer)',
    'fusaka', 'pectra', 'glamsterdam', 'dencun', 'firedancer', 'alpenglow', 'taproot', 'opcodes?', 'release candidate', 'roadmap', 'rollups?', 'layer[- ]2s?', 'protocol change',
    'network activation', 'devnet', 'core developers?'],
  legal: ['lawsuits?', 'sues?', 'sued', 'suing', 'court', 'judge', 'jury', 'verdict', 'charged with', 'charges (?:against|of|over|for)', '(?:criminal|fraud|federal|civil|felony) charges', 'faces? charges', 'files? charges', 'indict(?:s|ed|ment)?', 'convict(?:s|ed|ion)?', 'sentenc(?:e|ed|ing)', 'guilty',
    'pleads?', 'pleaded', 'arrest(?:s|ed)?', 'extradit(?:e|ed|ion)', 'settle(?:s|d|ment)?', 'fined', 'fines', 'penalt(?:y|ies)', 'enforcement', 'fraud(?:ulent|ster|sters)?', 'ponzi',
    'money laundering', 'class action', 'subpoenas?', 'investigat(?:es|ed|ing|ion|ions)', 'probes?', 'department of justice', 'prosecutors?', 'attorney general', 'whistleblowers?',
    'cease and desist', 'wells notice', 'appeals?', 'scam(?:s|mer|mers)?', 'insider trading', 'market manipulation', 'seiz(?:e|es|ed|ure)'],
  geopolitics: ['at war', 'war (?:in|with|on|against|escalates|spreads|begins|breaks out)', 'civil war', 'world war', 'wartime', 'invasion', 'invades?', 'missiles?', 'airstrikes?', 'ceasefire', 'sanction(?:s|ed)?', 'tariffs?', 'trade war', 'trade deal', 'geopolitic\\w*', 'embargo', 'coup',
    'nato', 'opec', 'export controls?', 'state of emergency', 'nuclear', 'military', 'troops', 'elections?', 'designations?', 'terror(?:ism|ist|ists)?', 'cartels?', 'blockade'],
  markets: ['surg(?:e|es|ed|ing)', 'soar(?:s|ed|ing)?', 'rall(?:y|ies|ied|ying)', 'plung(?:e|es|ed|ing)', 'tumbl(?:e|es|ed|ing)', 'crash(?:es|ed|ing)?', 'slump(?:s|ed|ing)?', 'sell-?offs?',
    'liquidations?', 'liquidated', 'all-time highs?', 'record highs?', 'record lows?', '(?:falls?|fell|drops?|dropped|slides?|slid|sinks?|sank|dips?|dipped|jumps?|jumped|climbs?|climbed|rises?|rose|gains?|gained|slips?|slipped) (?:to|below|above|past|under|over|by|\\d|\\$)',
    'prices?', 'market cap', 'open interest', 'funding rates?', 'volatility', 'bull (?:market|run)', 'bear market', 'bullish', 'bearish', 'short squeeze', 'stocks', 's&p 500', 'nasdaq',
    'dow jones', 'wall street', 'traders', 'breakout', 'correction', 'risk-off', 'risk-on', 'rebound(?:s|ed)?', 'whales?'],
  solana: ['solana', 'firedancer', 'alpenglow', 'jito', 'raydium', 'pump\\.fun'],
  ethereum: ['ethereum', 'ether', 'vitalik', 'buterin', 'beacon chain', 'arbitrum', 'op mainnet', 'op stack'],
  bitcoin: ['bitcoin', 'satoshi', 'lightning network', 'halving', 'hashrate', 'taproot', 'ordinals'],
  robinhood: ['robinhood'],
};
// Short names that only count when written in capitals ("SEC", not "sec").
const CAPS = {
  regulation: ['SEC', 'CFTC', 'FCA', 'ESMA', 'MiCA', 'FATF', 'FINRA', 'OCC', 'FDIC', 'IRS', 'FSB'],
  macro: ['CPI', 'PCE', 'GDP', 'PPI', 'ECB', 'BOJ', 'BoE', 'DXY', 'QE', 'QT', 'Fed'],
  legal: ['DOJ', 'FBI', 'OFAC', '(?:SEC|CFTC|DOJ|FTC|FCA|CFPB) [Cc]harges'],
  stablecoins: ['DAI', 'Circle'],
  solana: ['SOL'], ethereum: ['ETH'], bitcoin: ['BTC'], robinhood: ['HOOD'],
  markets: ['ATH'],
};
const RE = Object.fromEntries(Object.entries(WORDS).map(([k, list]) => [k, new RegExp(`(?<![A-Za-z0-9])(?:${list.join('|')})(?![A-Za-z0-9])`, 'gi')]));
const RE_CAPS = Object.fromEntries(Object.entries(CAPS).map(([k, list]) => [k, new RegExp(`(?<![A-Za-z0-9])\\$?(?:${list.join('|')})(?![A-Za-z0-9])`, 'g')]));
const count = (re, s) => { if (!re || !s) return 0; re.lastIndex = 0; let n = 0; while (n < 5 && re.exec(s)) n++; return n; };

// "Exchange trouble" needs a place where people trade or hold coins: an outage at a cloud company is not one.
const VENUE = /(?<![A-Za-z0-9])(?:exchanges?|binance|coinbase|kraken|okx|bybit|bitget|kucoin|gemini|bitfinex|htx|upbit|bithumb|crypto\.com|robinhood|hyperliquid|dex|trading platform|brokers?|brokerage|custodians?|lenders?|bridge|mainnet|blockchain|protocol|wallets?|withdrawals?|deposits?|stablecoin|crypto|sequencer|validators?)(?![A-Za-z0-9])/i;
// Words that tie a story to money or markets. A general news feed's story must hold one to be kept on rules or law alone.
const MONEY_WORDS = /(?<![A-Za-z0-9])(?:crypto\w*|bitcoin|blockchain|tokens?|stablecoins?|exchanges?|banks?|banking|securities|investors?|invest\w*|funds?|markets?|stocks?|shares|financial|finance|fintech|payments?|economy|economic|currency|dollar|bonds?|trading|traders?|brokers?|lenders?|loans?|mortgages?)(?![A-Za-z0-9])/i;

// Topics of a story from its title and description. `given` are topics its source always carries.
export function topicsOf(title, description = '', given = []) {
  const t = String(title ?? '').slice(0, 400), d = String(description ?? '').slice(0, 800);
  const out = new Set(given.filter((x) => TOPIC_IDS.includes(x)));
  for (const id of TOPIC_IDS) {
    const score = 2 * (count(RE[id], t) + count(RE_CAPS[id], t)) + count(RE[id], d) + count(RE_CAPS[id], d);
    if (score >= 2 && (id !== 'exchange' || VENUE.test(t + ' ' + d))) out.add(id);
  }
  return TOPIC_IDS.filter((id) => out.has(id));
}

// Is a story from a general news feed (business news, a ministry's press office) about our subject at all?
// Yes when it names a coin, or is about macro data, markets, ETFs, stablecoins, exchange trouble or geopolitics;
// a story that is only about rules, law, hacks or upgrades must also hold a word that ties it to money or markets.
export function passesGate(title, description = '', given = []) {
  const topics = topicsOf(title, description, given);
  if (!topics.length) return false;
  if (topics.some((x) => ['macro', 'markets', 'etf', 'stablecoins', 'exchange', 'geopolitics', 'solana', 'ethereum', 'bitcoin', 'robinhood'].includes(x))) return true;
  return MONEY_WORDS.test(String(title ?? '').slice(0, 400) + ' ' + String(description ?? '').slice(0, 800));
}

// ---------------------------------------------------------------- coins

// name = words that mean the coin (any case); the ticker counts when written in capitals, and for the short or
// everyday-word tickers marked `dollar` only with a "$" in front ("$LINK", not "link").
const COINS = [
  { sym: 'BTC', name: 'bitcoin' }, { sym: 'ETH', name: 'ethereum|ether' }, { sym: 'SOL', name: 'solana' }, { sym: 'XRP', name: 'xrp|ripple' },
  { sym: 'BNB', name: 'bnb|binance coin' }, { sym: 'DOGE', name: 'dogecoin' }, { sym: 'ADA', name: 'cardano' }, { sym: 'USDT', name: 'tether|usdt' },
  { sym: 'USDC', name: 'usdc|usd coin' }, { sym: 'DAI', name: null }, { sym: 'LINK', name: 'chainlink', dollar: true }, { sym: 'AVAX', name: 'avalanche' },
  { sym: 'TRX', name: 'tron', dollar: true }, { sym: 'TON', name: 'toncoin', dollar: true }, { sym: 'SUI', name: null }, { sym: 'HYPE', name: 'hyperliquid', dollar: true },
  { sym: 'LTC', name: 'litecoin' }, { sym: 'DOT', name: 'polkadot', dollar: true }, { sym: 'UNI', name: 'uniswap', dollar: true }, { sym: 'AAVE', name: 'aave' },
  { sym: 'ARB', name: 'arbitrum', dollar: true }, { sym: 'OP', name: 'op mainnet', dollar: true }, { sym: 'POL', name: 'polygon', dollar: true }, { sym: 'SHIB', name: 'shiba inu' },
  { sym: 'PEPE', name: null, dollar: true }, { sym: 'BONK', name: null }, { sym: 'JUP', name: null }, { sym: 'WIF', name: 'dogwifhat', dollar: true },
  { sym: 'XLM', name: 'stellar', dollar: false }, { sym: 'BCH', name: 'bitcoin cash' }, { sym: 'NEAR', name: 'near protocol', dollar: true }, { sym: 'APT', name: 'aptos', dollar: true },
  { sym: 'ENA', name: 'ethena', dollar: true }, { sym: 'USDE', name: 'usde' }, { sym: 'ZEC', name: 'zcash' }, { sym: 'XMR', name: 'monero' },
  { sym: 'SEND', name: null, dollar: true }, { sym: 'HOOD', name: 'robinhood' },
].map((c) => ({
  sym: c.sym,
  byName: c.name ? new RegExp(`(?<![A-Za-z0-9])(?:${c.name})(?![A-Za-z0-9])`, 'i') : null,
  byTicker: new RegExp(c.dollar ? `\\$${c.sym}(?![A-Za-z0-9])` : `(?<![A-Za-z0-9])\\$?${c.sym}(?![A-Za-z0-9])`),
}));

export function coinsOf(title, description = '') {
  const s = `${String(title ?? '').slice(0, 400)} \n ${String(description ?? '').slice(0, 800)}`;
  const out = [];
  for (const c of COINS) if ((c.byName && c.byName.test(s)) || c.byTicker.test(s)) out.push(c.sym);
  return out.slice(0, 12);
}

// ---------------------------------------------------------------- tone

// A small list of words that usually come with good news and with bad news for prices. Tone = (good - bad) / (good + bad + 1),
// counted over the title and the description: one bad word gives -0.5, two give -0.67, one of each gives 0. It does not
// understand "not", irony or context, so it is a hint and no more.
export const GOOD_WORDS = ['approv(?:e|es|ed|al|als)', 'surg(?:e|es|ed|ing)', 'rall(?:y|ies|ied)', 'gains?', 'gained', 'record highs?', 'all-time highs?', 'soar(?:s|ed)?', 'jump(?:s|ed)?',
  'climb(?:s|ed)?', 'rebound(?:s|ed)?', 'recover(?:s|ed|y)?', 'inflows?', 'bullish', 'wins?', 'won', 'partnership', 'adopt(?:s|ed|ion)', 'launch(?:es|ed)?', 'beats?', 'boost(?:s|ed)?',
  'growth', 'breakthrough', 'resolved', 'restored', 'expands?', 'cleared', 'greenlights?', 'milestone', 'optimis(?:m|tic)', 'strong(?:er)?', 'tops', 'profit(?:s|able)?'];
export const BAD_WORDS = ['hack(?:s|ed)?', 'exploit(?:s|ed)?', 'stolen', 'thef?ts?', 'drain(?:s|ed)?', 'breach(?:es|ed)?', 'crash(?:es|ed)?', 'plung(?:e|es|ed)', 'tumbl(?:e|es|ed)', 'slump(?:s|ed)?',
  'sinks?', 'sank', 'falls?', 'fell', 'drops?', 'dropped', 'slides?', 'slid', 'sell-?offs?', 'liquidations?', 'liquidated', 'outflows?', 'bearish', 'lawsuits?', 'sues?', 'sued', 'charged',
  'fraud', 'scams?', 'bans?', 'banned', 'crackdown', 'fined', 'penalt(?:y|ies)', 'bankrupt(?:cy)?', 'insolven(?:t|cy)', 'halt(?:s|ed)?', 'suspend(?:s|ed)?', 'outages?', 'de-?peg(?:s|ged)?',
  'delist(?:s|ed)?', 'reject(?:s|ed)?', 'denied', 'warn(?:s|ed|ing|ings)?', 'fears?', 'collapse(?:s|d)?', 'default(?:s|ed)?', 'sanction(?:s|ed)?', 'recession', 'layoffs?', 'downgrade(?:s|d)?',
  'investigat(?:es|ed|ing|ion)', 'probes?', 'subpoenas?', 'indict(?:ed|ment)?', 'convicted', 'guilty', 'ponzi', 'rug ?pulls?', 'vulnerabilit(?:y|ies)', 'attack(?:s|ed)?', 'loss(?:es)?',
  'losing', 'lost', 'weak(?:er|ens)?', 'slow(?:s|ed|down)?', 'delays?', 'delayed', 'fail(?:s|ed|ure)?', 'panic', 'crisis', 'risks?', 'trouble', 'degraded', 'compromised', 'frozen', 'freez(?:e|es)'];
const RE_GOOD = new RegExp(`(?<![A-Za-z0-9])(?:${GOOD_WORDS.join('|')})(?![A-Za-z0-9])`, 'gi');
const RE_BAD = new RegExp(`(?<![A-Za-z0-9])(?:${BAD_WORDS.join('|')})(?![A-Za-z0-9])`, 'gi');
const countAll = (re, s) => { re.lastIndex = 0; let n = 0; while (n < 20 && re.exec(s)) n++; return n; };

export function toneOf(title, description = '') {
  const s = `${String(title ?? '').slice(0, 400)} . ${String(description ?? '').slice(0, 800)}`;
  const good = countAll(RE_GOOD, s), bad = countAll(RE_BAD, s);
  return Math.round(((good - bad) / (good + bad + 1)) * 100) / 100;
}

// ---------------------------------------------------------------- impact

// Words in a title that mark something sudden or decisive.
export const STRONG_WORDS = ['hack(?:s|ed)?', 'exploit(?:s|ed)?', 'stolen', 'drain(?:s|ed)?', 'heist', '(?:halt|halts|halted|pause|pauses|paused|suspend|suspends|suspended|freeze|freezes) (?:all )?(?:customer |user )?(?:withdrawals?|trading)',
  'outage', 'de-?peg(?:s|ged)?', 'bankrupt(?:cy)?', 'insolven(?:t|cy)', 'emergency', 'crash(?:es|ed)?', 'plung(?:e|es|ed)', 'collapse(?:s|d)?', 'bans?', 'banned', 'sues?', 'sued',
  'charged with', '(?:SEC|CFTC|DOJ|FTC|FCA|CFPB) charges', '(?:criminal|fraud|federal) charges', 'indict(?:s|ed)', 'approves?', 'approved', 'rejects?', 'rejected', 'rate cut', 'rate hike', '(?:cuts?|raises?|hikes?|lowers?) (?:interest )?rates', 'record high', 'all-time high',
  'declares? war (?:on|against)', 'invasion', 'invades?', 'airstrikes?', 'sanctions', 'defaults?', 'liquidations', 'shutdown', 'arrest(?:s|ed)', 'seiz(?:es|ed|ure)', 'guilty', 'convicted', 'delist(?:s|ed|ing)?', 'signs? into law', 'passes'];
const RE_STRONG = new RegExp(`(?<![A-Za-z0-9])(?:${STRONG_WORDS.join('|')})(?![A-Za-z0-9])`, 'i');
// How much each topic adds. A story gets the largest of its topics, not the sum.
export const TOPIC_POINTS = { hacks: 2, exchange: 2, macro: 1, regulation: 1, legal: 1, stablecoins: 1, etf: 1, geopolitics: 1, markets: 1, upgrades: 0, solana: 0, ethereum: 0, bitcoin: 0, robinhood: 0 };
export const IMPACT_RULES = { high_at: 6, medium_at: 4, tier1: 2, tier2: 1, tier3: 0, status_page: 1, two_sources: 2, three_sources: 3, strong_word: 2, big_money_usd: 100e6, big_money: 2, rate_decision: 4 };

// The largest dollar figure written in a text ("$1.5 billion", "$120M", "$3,000,000"), or null.
export function moneyIn(text) {
  const s = String(text ?? '').slice(0, 1200);
  const re = /\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(trillion|billion|million|thousand|bn|tn|mn|[bmkt])?(?![A-Za-z])/gi;
  const mult = { trillion: 1e12, tn: 1e12, t: 1e12, billion: 1e9, bn: 1e9, b: 1e9, million: 1e6, mn: 1e6, m: 1e6, thousand: 1e3, k: 1e3 };
  let best = null, m, n = 0;
  while (n++ < 20 && (m = re.exec(s))) {
    const v = Number(m[1].replace(/,/g, '')) * (mult[(m[2] ?? '').toLowerCase()] ?? 1);
    if (Number.isFinite(v) && (best === null || v > best)) best = v;
  }
  return best;
}

// low / medium / high, from points that are added up in the open:
//   +2 official source (tier 1), +1 major outlet (tier 2), +0 aggregate (tier 3); a status page counts +1 (official, but it speaks for one service only)
//   + the largest of its topics' points (hacks and exchange trouble 2; macro, regulation, legal, stablecoins, ETFs, geopolitics, market moves 1)
//   +2 when two independent tier-1/2 sources carry it, +3 when three or more do
//   +2 when the title holds a strong word (hacked, halts withdrawals, approves, sues, rate cut, ...)
//   +2 when a hack or exchange-trouble story names $100 million or more
//   +4 for the Fed's own rate-decision statement
// 6 or more is high, 4 or 5 is medium, less is low. A routine item (planned maintenance) is always low. `cap` holds a
// story at that level at most: exchange and layer-2 status pages post many small notices, so one alone is never above medium.
// `composed` marks a title this program wrote itself (a row of a data list): its wording earns no "strong word" points.
export function impactOf({ tier = 3, topics = [], independent = 1, title = '', description = '', routine = false, amount_usd = null, rate_decision = false, status = false, cap = null, composed = false } = {}) {
  const why = [];
  let points = 0;
  const R = IMPACT_RULES;
  if (status) { points += R.status_page; why.push('status page'); }
  else if (tier === 1) { points += R.tier1; why.push('official source'); } else if (tier === 2) { points += R.tier2; why.push('major outlet'); }
  let top = 0, topId = null;
  for (const t of topics) if ((TOPIC_POINTS[t] ?? 0) > top) { top = TOPIC_POINTS[t]; topId = t; }
  if (top) { points += top; why.push(`topic: ${TOPICS.find((t) => t.id === topId).label.toLowerCase()}`); }
  if (independent >= 3) { points += R.three_sources; why.push(`${independent} independent sources`); } else if (independent === 2) { points += R.two_sources; why.push('2 independent sources'); }
  if (!composed && RE_STRONG.test(String(title).slice(0, 400))) { points += R.strong_word; why.push('strong word in the title'); }
  const money = amount_usd ?? moneyIn(`${title} ${description}`);
  if (money !== null && money >= R.big_money_usd && (topics.includes('hacks') || topics.includes('exchange'))) { points += R.big_money; why.push('$100 million or more at stake'); }
  if (rate_decision) { points += R.rate_decision; why.push('central bank rate decision'); }
  if (routine) return { impact: 'low', points, why: [...why, 'routine notice'] };
  const impact = points >= R.high_at ? 'high' : points >= R.medium_at ? 'medium' : 'low';
  if (cap === 'medium' && impact === 'high') return { impact: 'medium', points, why: [...why, 'held at medium: one status notice on its own'] };
  return { impact, points, why };
}

// The Fed's statement after a rate meeting, by its own title.
export const isRateDecision = (sourceId, title) => sourceId === 'fed-press' && /\bFOMC statement\b/i.test(String(title));

// A status-page entry that is only planned work, not a fault.
export const isRoutineStatus = (title, description = '') => {
  const t = String(title).toLowerCase();
  return /scheduled|maintenance|upcoming|migration|planned|upgrade/.test(t) && !/outage|incident|degraded|down\b|unavailable|delay|halt|suspend|investigating/.test(t);
};
