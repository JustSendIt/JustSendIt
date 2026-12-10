// Where the news comes from. Every source here is free, public and needs no key or login.
// The list is the owner's trading bot's (owner, 2026-12-10: "Add the news code from the trading bot to the market data page"),
// where each source was checked by fetching it on 9 December 2026; the ones that did not answer correctly, or whose robots.txt
// says no, are listed at the bottom with the reason and are not read. On this site every one is read under the site's own
// name (HONEST_UA): a source that turns that name away shows as failing on the page and is never worked around.
//
// Tiers:  1 = official (a central bank, a regulator, a project's own blog or status page)
//         2 = a major news outlet's own public feed
//         3 = data and aggregates (lists and counts gathered by someone else)
//
// Fields:  id, name, tier, kind, url, every (seconds between reads)
//          topics   topics every item from this source gets (a Fed release is always "macro")
//          gate     true = keep an item only if its words match at least one topic (for general news feeds)
//          us_gov   true = a work of the US government, in the public domain: its full text may be kept
//          full     true = the feed itself carries the full text, which is kept as the story's detail
//          status   true = a status page: planned maintenance is routine, an incident is "exchange trouble"
//          cap      'medium' = one entry from this source alone is never rated above medium (busy status pages)
//          publisher  who is speaking; two sources with the same publisher count once when sources are counted
//          hosts    other sites this source's links or redirects use (they join the list of sites that may be fetched)

const MIN = 60;

export const SOURCES = [
  // ---- tier 1: official
  { id: 'fed-press', name: 'Federal Reserve', tier: 1, kind: 'feed', url: 'https://www.federalreserve.gov/feeds/press_all.xml', every: 5 * MIN, topics: ['macro'], us_gov: true, what: 'Federal Reserve Board press releases (rate decisions, statements, rules)' },
  { id: 'fed-speeches', name: 'Federal Reserve speeches', tier: 1, kind: 'feed', url: 'https://www.federalreserve.gov/feeds/speeches.xml', every: 15 * MIN, topics: ['macro'], us_gov: true, publisher: 'fed-press', what: 'Speeches by Federal Reserve governors' },
  { id: 'sec-press', name: 'SEC', tier: 1, kind: 'feed', url: 'https://www.sec.gov/news/pressreleases.rss', every: 10 * MIN, topics: ['regulation'], us_gov: true, what: 'Securities and Exchange Commission press releases' },
  { id: 'sec-statements', name: 'SEC statements', tier: 1, kind: 'feed', url: 'https://www.sec.gov/news/statements.rss', every: 15 * MIN, topics: ['regulation'], us_gov: true, publisher: 'sec-press', what: 'Statements by SEC commissioners and staff' },
  { id: 'treasury-press', name: 'US Treasury', tier: 1, kind: 'treasury', url: 'https://home.treasury.gov/news-data/press-releases/search/{year}.json', every: 15 * MIN, topics: [], gate: true, us_gov: true, what: 'US Treasury press releases (the site\'s own list for the year; it has no RSS feed)' },
  { id: 'occ-news', name: 'OCC', tier: 1, kind: 'feed', url: 'https://www.occ.gov/rss/occ_news.xml', every: 15 * MIN, topics: ['regulation'], us_gov: true, what: 'Office of the Comptroller of the Currency (US bank regulator) news releases' },
  { id: 'federal-register', name: 'Federal Register', tier: 1, kind: 'fedreg', url: 'https://www.federalregister.gov/api/v1/documents.json?conditions%5Bterm%5D=%22digital+asset%22+%7C+cryptocurrency+%7C+stablecoin&order=newest&per_page=20', every: 60 * MIN, topics: ['regulation'], us_gov: true, what: 'New US rules and notices that mention digital assets, cryptocurrency or stablecoins' },
  { id: 'ecb-press', name: 'European Central Bank', tier: 1, kind: 'feed', url: 'https://www.ecb.europa.eu/rss/press.html', every: 15 * MIN, topics: ['macro'], what: 'ECB press releases, speeches and decisions' },
  { id: 'bis-press', name: 'Bank for International Settlements', tier: 1, kind: 'feed', url: 'https://www.bis.org/doclist/all_pressrels.rss', every: 15 * MIN, topics: ['macro'], what: 'BIS and Basel Committee press releases' },
  { id: 'boe-news', name: 'Bank of England', tier: 1, kind: 'feed', url: 'https://www.bankofengland.co.uk/rss/news', every: 15 * MIN, topics: ['macro'], what: 'Bank of England news' },
  { id: 'ethereum-blog', name: 'Ethereum Foundation blog', tier: 1, kind: 'feed', url: 'https://blog.ethereum.org/en/feed.xml', every: 15 * MIN, topics: ['ethereum'], what: 'Ethereum Foundation announcements and upgrade notices' },
  { id: 'bitcoin-optech', name: 'Bitcoin Optech', tier: 1, kind: 'feed', url: 'https://bitcoinops.org/feed.xml', every: 15 * MIN, topics: ['bitcoin', 'upgrades'], full: true, what: 'Weekly technical newsletter on Bitcoin software and protocol changes' },
  { id: 'solana-status', name: 'Solana status', tier: 1, kind: 'feed', url: 'https://status.solana.com/history.rss', every: 5 * MIN, topics: ['solana'], status: true, full: true, what: 'Solana network incidents (quiet since early 2024: silence here means no incident was posted)' },
  { id: 'coinbase-status', name: 'Coinbase status', tier: 1, kind: 'feed', url: 'https://status.coinbase.com/history.rss', every: 5 * MIN, topics: [], status: true, cap: 'medium', full: true, what: 'Coinbase incidents and maintenance' },
  { id: 'kraken-status', name: 'Kraken status', tier: 1, kind: 'feed', url: 'https://status.kraken.com/history.rss', every: 5 * MIN, topics: [], status: true, cap: 'medium', full: true, what: 'Kraken incidents and maintenance' },
  { id: 'base-status', name: 'Base status', tier: 1, kind: 'feed', url: 'https://status.base.org/history.rss', every: 10 * MIN, topics: ['ethereum'], status: true, cap: 'medium', full: true, hosts: ['base-l2.statuspage.io'], what: 'Base (Ethereum layer 2) incidents' },
  { id: 'arbitrum-status', name: 'Arbitrum status', tier: 1, kind: 'feed', url: 'https://status.arbitrum.io/history.rss', every: 10 * MIN, topics: ['ethereum'], status: true, cap: 'medium', full: true, what: 'Arbitrum (Ethereum layer 2) incidents' },

  // ---- tier 2: major outlets' own public feeds
  { id: 'coindesk', name: 'CoinDesk', tier: 2, kind: 'feed', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', every: 10 * MIN, topics: [], what: 'CoinDesk news feed' },
  { id: 'theblock', name: 'The Block', tier: 2, kind: 'feed', url: 'https://www.theblock.co/rss.xml', every: 10 * MIN, topics: [], what: 'The Block news feed' },
  { id: 'decrypt', name: 'Decrypt', tier: 2, kind: 'feed', url: 'https://decrypt.co/feed', every: 10 * MIN, topics: [], what: 'Decrypt news feed' },
  { id: 'cointelegraph', name: 'Cointelegraph', tier: 2, kind: 'feed', url: 'https://cointelegraph.com/rss', every: 10 * MIN, topics: [], what: 'Cointelegraph news feed' },
  { id: 'bitcoin-magazine', name: 'Bitcoin Magazine', tier: 2, kind: 'feed', url: 'https://bitcoinmagazine.com/feed', every: 15 * MIN, topics: [], full: true, what: 'Bitcoin Magazine feed (carries full text)' },
  { id: 'dlnews', name: 'DL News', tier: 2, kind: 'feed', url: 'https://www.dlnews.com/arc/outboundfeeds/rss/', every: 15 * MIN, topics: [], full: true, what: 'DL News feed (carries full text; its newest item was 8 days old when checked)' },
  { id: 'cryptoslate', name: 'CryptoSlate', tier: 2, kind: 'feed', url: 'https://cryptoslate.com/feed/', every: 15 * MIN, topics: [], what: 'CryptoSlate news feed' },
  { id: 'unchained', name: 'Unchained', tier: 2, kind: 'feed', url: 'https://unchainedcrypto.com/feed/', every: 15 * MIN, topics: [], full: true, what: 'Unchained news feed (carries full text)' },
  { id: 'protos', name: 'Protos', tier: 2, kind: 'feed', url: 'https://protos.com/feed/', every: 15 * MIN, topics: [], full: true, what: 'Protos news feed (carries full text)' },
  { id: 'cnbc-economy', name: 'CNBC', tier: 2, kind: 'feed', url: 'https://www.cnbc.com/id/20910258/device/rss/rss.html', every: 10 * MIN, topics: [], gate: true, what: 'CNBC economy feed' },
  { id: 'cnbc-markets', name: 'CNBC markets', tier: 2, kind: 'feed', url: 'https://www.cnbc.com/id/15839069/device/rss/rss.html', every: 10 * MIN, topics: [], gate: true, publisher: 'cnbc-economy', what: 'CNBC markets feed' },
  { id: 'cnbc-finance', name: 'CNBC finance', tier: 2, kind: 'feed', url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html', every: 15 * MIN, topics: [], gate: true, publisher: 'cnbc-economy', what: 'CNBC finance feed' },
  { id: 'bbc-business', name: 'BBC News', tier: 2, kind: 'feed', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', every: 15 * MIN, topics: [], gate: true, hosts: ['www.bbc.co.uk', 'www.bbc.com'], what: 'BBC business feed' },

  // ---- tier 3: data and aggregates
  { id: 'defillama-hacks', name: 'DeFiLlama hacks list', tier: 3, kind: 'hacks', url: 'https://api.llama.fi/hacks', every: 15 * MIN, topics: ['hacks'], what: 'DeFiLlama\'s list of hacks and exploits, with the amount lost' },
  { id: 'defillama-pegs', name: 'DeFiLlama stablecoin prices', tier: 3, kind: 'pegs', url: 'https://coins.llama.fi/prices/current/coingecko:tether,coingecko:usd-coin,coingecko:dai', every: 10 * MIN, topics: ['stablecoins'], what: 'The current price of USDT, USDC and DAI, to notice one slipping off $1 (a reading, not a story)' },
  { id: 'gdelt', name: 'GDELT news index', tier: 3, kind: 'gdelt', url: 'https://api.gdeltproject.org/api/v2/doc/doc', every: 15 * MIN, topics: [], gate: true, what: 'GDELT DOC 2.0: headlines about crypto from a short list of large newsrooms, plus hourly counts and tone of crypto coverage' },
];

// The official schedules behind the calendar. Read a few times a day.
export const CALENDARS = [
  { id: 'cal-fed', name: 'Federal Reserve calendar', tier: 1, kind: 'cal-fed', url: 'https://www.federalreserve.gov/json/calendar.json', every: 360 * MIN, what: 'The Fed\'s own calendar: FOMC meetings, press conferences, minutes, the Beige Book, speeches' },
  { id: 'cal-fomc', name: 'FOMC meeting calendar', tier: 1, kind: 'cal-fomc', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', every: 720 * MIN, page: true, what: 'FOMC meeting dates for this year and next (a page, not a feed)' },
  { id: 'cal-bls', name: 'BLS release schedule', tier: 1, kind: 'cal-bls', url: 'https://www.bls.gov/schedule/news_release/bls.ics', every: 360 * MIN, what: 'Bureau of Labor Statistics release times: CPI, the jobs report, PPI, job openings' },
  { id: 'cal-bls-next', name: 'BLS schedule for next year', tier: 1, kind: 'cal-bls-next', url: 'https://www.bls.gov/schedule/{nextyear}/home.htm', every: 720 * MIN, page: true, what: 'The same schedule for next year (the calendar file stops at 31 December)' },
  { id: 'cal-bea', name: 'BEA release schedule', tier: 1, kind: 'cal-bea', url: 'https://apps.bea.gov/API/signup/release_dates.json', every: 360 * MIN, what: 'Bureau of Economic Analysis release times: GDP, personal income and outlays (PCE), trade' },
];

// Newsrooms whose headlines are taken from GDELT's index. Only the headline and the link are kept from these.
export const GDELT_DOMAINS = {
  'reuters.com': 'Reuters', 'apnews.com': 'AP News', 'bloomberg.com': 'Bloomberg', 'ft.com': 'Financial Times', 'wsj.com': 'The Wall Street Journal',
  'nytimes.com': 'The New York Times', 'theguardian.com': 'The Guardian', 'economist.com': 'The Economist', 'forbes.com': 'Forbes',
  'fortune.com': 'Fortune', 'axios.com': 'Axios', 'politico.com': 'Politico', 'barrons.com': 'Barron\'s', 'npr.org': 'NPR',
};

// Checked and NOT read, with the reason. Kept here so nobody adds them back without knowing why.
export const DROPPED = [
  { name: 'CFTC', url: 'https://www.cftc.gov/RSS/RSSGP/rssgp.xml', why: 'the site sits behind a bot filter that challenged this reader, and this reader does not work around such filters; CFTC news still arrives through the outlets and the Federal Register' },
  { name: 'The Defiant', url: 'https://thedefiant.io/feed', why: 'the feed address redirects to /api/feed, and the site\'s robots.txt closes /api/ to every automated reader' },
  { name: 'Blockworks', url: 'https://blockworks.com/feed', why: 'the feed answers, but its newest story is dated 7 January 2026: it is no longer kept up' },
  { name: 'MarketWatch', url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories', why: 'the feed answers, but marketwatch.com\'s robots.txt forbids automated collection without written permission from Dow Jones' },
  { name: 'Yahoo Finance', url: 'https://feeds.finance.yahoo.com/rss/2.0/headline', why: 'the feed host\'s robots.txt disallows everything; the two older feed addresses answer 404' },
  { name: 'Solana news', url: 'https://solana.com/news/rss.xml', why: 'answered 429 (too many requests) to every try, robots.txt included; Solana\'s status page is read instead' },
  { name: 'Robinhood status', url: 'https://status.robinhood.com/history.rss', why: 'the feed answers, but its newest entry is from April 2022' },
  { name: 'US Treasury RSS', url: 'https://home.treasury.gov/news/press-releases/feed', why: '404: Treasury has no RSS feed; its own JSON list of press releases is read instead' },
  { name: 'GitHub release feeds (Solana, Ethereum and Bitcoin clients)', url: 'https://github.com/anza-xyz/agave/releases.atom', why: 'GitHub\'s robots.txt disallows *.atom addresses' },
  { name: 'US Treasury auction list', url: 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/upcoming_auctions', why: 'answers, but its newest row is an auction on 29 October 2026: the list is no longer kept up' },
  { name: 'IMF news', url: 'https://www.imf.org/en/News/RSS', why: 'the feed address answers 404: there is no feed there now' },
  { name: 'FDIC press releases', url: 'https://www.fdic.gov/news/press-releases/rss.xml', why: 'the feed address answers 404: there is no feed there now' },
  { name: 'New York Fed', url: 'https://www.newyorkfed.org/feeds/press_releases', why: 'the feed address redirects to an error page' },
  { name: 'Binance announcements', url: 'https://www.binance.com/en/support/announcement/rss', why: 'answered 202 with an empty body (a browser check), not a feed' },
];

export const sourceById = (id) => SOURCES.find((s) => s.id === id) ?? CALENDARS.find((s) => s.id === id) ?? null;
export const publisherOf = (id) => { const s = sourceById(id); return s ? (s.publisher ?? s.id) : id; };

// Every site this reader may talk to: the sources' own hosts and the hosts their links use. Nothing else is ever fetched.
export function allowedHosts(sources = SOURCES, calendars = CALENDARS) {
  const set = new Set();
  for (const s of [...sources, ...calendars]) {
    try { set.add(new URL(s.url.replace(/\{\w+\}/g, '2026')).hostname.toLowerCase()); } catch { /* a bad address is simply not on the list */ }
    for (const h of s.hosts ?? []) set.add(h.toLowerCase());
  }
  return set;
}
