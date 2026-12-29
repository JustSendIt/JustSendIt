/* Connecting a wallet: one door, the right chain, and a disconnect that means what it says.
 *
 * Three things were wrong and each was invisible in a different way.
 *   · "Connect a wallet →" did not connect a wallet on two of the four places it appeared — it opened
 *     the sign-in panel and left the reader to find the wallet tab.
 *   · Every connect except the swap left the wallet on whatever network it was already showing, so the
 *     site read balances and holdings on a chain the reader was not on: nothing on screen, nothing wrong
 *     on screen to explain it.
 *   · "Disconnect wallet" was offered to accounts whose wallet is their only way in, where the server
 *     refuses it — so the reader found out by being refused.
 *
 * ensureRobinhoodChain is exercised for real: the function is lifted out of chain.js and run against
 * fake providers, because the branch that matters (a wallet that has never seen this chain) cannot be
 * reached by reading.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './_paths.mjs';

const PUB = path.join(ROOT, 'public');
const AUTH = readFileSync(path.join(PUB, 'auth.js'), 'utf8');
const CHAIN = readFileSync(path.join(PUB, 'chain.js'), 'utf8');
const WALLET = readFileSync(path.join(PUB, 'wallet.js'), 'utf8');
const ABOUT = readFileSync(path.join(PUB, 'about.js'), 'utf8');
const HOME = readFileSync(path.join(PUB, 'home.js'), 'utf8');
const SRC = readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const results = [];
const check = (n, ok, extra) => results.push([n, !!ok, extra === undefined ? '' : String(extra)]);

// assertions read CODE, not the comments that explain the code
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const AUTH_C = strip(AUTH), CHAIN_C = strip(CHAIN), WALLET_C = strip(WALLET);

try {
  /* ═══════════ 1. one door ═══════════ */
  {
    check('there is a single public way to connect a wallet', /AUTH\.connectWallet = async function/.test(AUTH_C));
    check('  ...signed in, it links without a detour through the panel', /if \(AUTH\.user\) return AUTH\.linkWallet\(opts\.note\)/.test(AUTH_C));
    check('  ...signed out, it opens the panel already running the wallet sign-in',
      /openModal\(\);[\s\S]{0,320}?#btn-wallet-signin[\s\S]{0,60}?click\(\)/.test(AUTH_C));
    check('  ...on the ways in, whatever step a previous visit left showing (openModal resets to them)',
      /if \(AUTH\._reset2fa\) AUTH\._reset2fa\(\);/.test(AUTH_C) && /AUTH\._reset2fa = function \(\) \{[\s\S]{0,200}?showStep\('choose'\);/.test(AUTH_C));
    /* The signed-out path deliberately reuses the modal's handler: it already deals with a brand-new
       account, an address linked elsewhere, an invite the server wants first, and a wallet that is only
       the first factor. A second copy of that would drift from the first. */
    check('  ...rather than a second copy of the hardest flow on the site',
      (AUTH_C.match(/purpose=signin/g) || []).length === 1);

    check('the about page\'s connect buttons connect', /\['gs-connect', 'pillar-connect'\][\s\S]{0,400}?AUTH\.connectWallet\(\)/.test(strip(ABOUT)));
    check('  ...and its JOIN buttons still just open the panel', /\['gs-join', 'join-signin'\][\s\S]{0,120}?openAuth/.test(strip(ABOUT)));
    check('the landing page\'s connect button goes through the same door', /AUTH\.connectWallet\(/.test(strip(HOME)));
  }

  /* ═══════════ 2. the right chain, every time ═══════════ */
  {
    check('every connect lands on Robinhood Chain, not just the swap',
      /window\.ensureRobinhoodChain\(chosen\.provider, 'connect'\)/.test(WALLET_C));
    check('  ...and the result rides along so a caller can say something useful', /chainOk: chainOk/.test(WALLET_C));
    /* A personal_sign is chain-agnostic. Refusing the sign-in because somebody declined a network switch
       would be a worse outcome than the one this fixes. */
    check('  ...but a refused switch never refuses the sign-in',
      /catch \{ chainOk = false; \}/.test(WALLET_C) && !/throw[\s\S]{0,80}?ensureRobinhoodChain/.test(WALLET_C));
    check('the chain helpers act on the provider that was actually connected',
      /async function ensureRobinhoodChain\(prov, why\)/.test(CHAIN_C) && /async function addRobinhoodChain\(prov\)/.test(CHAIN_C));
    check('  ...and the swap still names itself in its own refusal', /ensureRobinhoodChain\(null, 'swap'\)/.test(CHAIN_C));

    /* THE REAL THING. Lift ensureRobinhoodChain + addRobinhoodChain out and run them against providers
       that answer the way real wallets do. */
    const chainId = (/const RH_CHAIN = \{[\s\S]*?hexId: '([^']+)'/.exec(CHAIN) || [])[1];
    check('the chain id is Robinhood Chain', chainId === '0x1237', chainId);

    const toasts = [];
    const ens = (/async function ensureRobinhoodChain[\s\S]*?\n\}/.exec(CHAIN) || [''])[0];
    const add = (/async function addRobinhoodChain[\s\S]*?\n\}/.exec(CHAIN) || [''])[0];
    let ensure = null;
    try {
      ensure = new Function('RH_CHAIN', 'sendToast', 'wprov', `${add}\n${ens}\nreturn ensureRobinhoodChain;`)(
        { hexId: chainId, name: 'Robinhood Chain', rpc: 'x', explorer: 'y', currency: {} },
        (t) => toasts.push(String(t)), () => null);
    } catch (e) { check('ensureRobinhoodChain could be lifted out and run', false, e.message); }

    if (typeof ensure === 'function') {
      const mk = (cur, onSwitch, onAdd) => {
        const calls = [];
        return { calls, provider: { request: async ({ method }) => {
          calls.push(method);
          if (method === 'eth_chainId') { if (cur === 'unsupported') throw new Error('no'); return cur; }
          if (method === 'wallet_switchEthereumChain' && onSwitch) { const e = new Error(onSwitch.msg); e.code = onSwitch.code; throw e; }
          if (method === 'wallet_addEthereumChain' && onAdd) { const e = new Error(onAdd.msg); e.code = onAdd.code; throw e; }
          return null;
        } } };
      };
      const run = async (cur, onSwitch, onAdd, why) => { toasts.length = 0; const m = mk(cur, onSwitch, onAdd); const ok = await ensure(m.provider, why || 'connect'); return { ok, calls: m.calls, toasts: toasts.slice() }; };

      const already = await run(chainId);
      check('a wallet already on Robinhood Chain is never interrupted',
        already.ok === true && already.calls.length === 1 && already.calls[0] === 'eth_chainId', already.calls.join('→'));
      const switched = await run('0x1');
      check('a wallet on another chain is switched', switched.ok === true && switched.calls.includes('wallet_switchEthereumChain'));
      const added = await run('0x1', { code: 4902, msg: 'Unrecognized chain ID' }, null, 'swap');
      check('for the swap, a wallet that has never seen this chain is offered it',
        added.ok === true && added.calls.includes('wallet_addEthereumChain'), added.calls.join('→'));
      /* A sign-in or a link is read-only and its signature is chain-agnostic: a connect never asks the wallet to ADD a
         network (Coinbase Wallet and Phantom refuse the ask outright, and it is a strange thing to see beside "sign a
         free message") — it reports false, quietly, and the sign-in goes on. */
      const notOffered = await run('0x1', { code: 4902, msg: 'Unrecognized chain ID "0x1237". Try adding the chain using wallet_addEthereumChain first.' });
      check('for a connect, a wallet that has never seen this chain is NOT asked to add it, and no toast is shown', notOffered.ok === false && !notOffered.calls.includes('wallet_addEthereumChain') && notOffered.toasts.length === 0, notOffered.calls.join('→') + ' toasts=' + JSON.stringify(notOffered.toasts));
      const unsupported = await run('0x2105', { code: -32603, msg: 'Unsupported chain id' });
      check('  ...nor is a wallet that says the chain is unsupported in its own words', unsupported.ok === false && !unsupported.calls.includes('wallet_addEthereumChain') && unsupported.toasts.length === 0, unsupported.calls.join('→') + ' toasts=' + JSON.stringify(unsupported.toasts));
      const refusedSwitch = await run('0x1', { code: 4001, msg: 'User rejected' });
      check('a refused switch reports false rather than pretending, and a connect says nothing about it', refusedSwitch.ok === false && refusedSwitch.toasts.length === 0, JSON.stringify(refusedSwitch.toasts));
      const swapRefused = await run('0x1', { code: 4001, msg: 'User rejected' }, null, 'swap');
      check('  ...the swap, which needs the chain, says so in one toast', swapRefused.ok === false && swapRefused.toasts.length === 1 && /swap/i.test(swapRefused.toasts[0]), JSON.stringify(swapRefused.toasts));
      const refusedAdd = await run('0x1', { code: 4902, msg: 'Unrecognized chain ID' }, { code: 4001, msg: 'rejected' }, 'swap');
      check('  ...and so does a refused add (swap)', refusedAdd.ok === false, refusedAdd.calls.join('→'));
      const noChainId = await run('unsupported');
      check('a provider that cannot answer eth_chainId still gets switched',
        noChainId.ok === true && noChainId.calls.includes('wallet_switchEthereumChain'));
    }
  }

  /* ═══════════ 3. disconnect means what it says ═══════════ */
  {
    check('the menu knows how you signed in, from the server\'s own answer', /Array\.isArray\(user\.methods\)/.test(AUTH_C));
    check('  ...and /api/me actually sends it', /methods: identityTypes\(me\.id\)/.test(SRC));
    /* The first version read an ABSENT methods list as "wallet only", which would have hidden Sign out
       for every account and turned Disconnect into a logout for people who have an email. */
    check('not knowing is never treated as wallet-only',
      /const walletOnly = !!methods && methods\.length > 0 && !methods\.some\(m => m !== 'wallet'\)/.test(AUTH_C));
    check('a wallet-only account signs out instead of being refused an unlink',
      /if \(walletOnly\) \{ setProfileOpen\(wrap, false\); AUTH\.logout\(\); return; \}/.test(AUTH_C));
    check('  ...and is not shown two buttons that do the same thing',
      /if \(walletOnly && user\.wallets && user\.wallets\.length\) out\.hidden = true;/.test(AUTH_C));
    check('an account with another way in keeps its session when it drops a wallet',
      /await AUTH\.disconnectWallet\(\)/.test(AUTH_C) && /AUTH\.disconnectWallet = async function/.test(AUTH_C));
    check('  ...and the confirmation says which of the two is about to happen',
      /walletOnly[\s\S]{0,120}?this signs you out/.test(AUTH_C));
    check('the server still refuses to strand a wallet-only account',
      /your wallet is your only way to sign in, so disconnecting it would lock you out/.test(SRC));
  }
  /* ═══════════ 4. everything about getting in, in one place ═══════════ */
  {
    const PHTML = readFileSync(path.join(PUB, 'profile.html'), 'utf8');
    const PJS = strip(readFileSync(path.join(PUB, 'profile.js'), 'utf8'));
    const sec = (/<details class="setting-card" id="sec-security">[\s\S]*?<\/details>/.exec(PHTML) || [''])[0];
    check('there is a Security panel', !!sec);
    for (const [what, id] of [
      ['which ways in you have',      'pf-methods'],
      ['every linked wallet',         'wl-list'],
      ['adding another wallet',       'link-wallet-btn'],
      ['an authenticator app',        'totp-start-btn'],
      ['a wallet as the second factor','wallet-2fa-btn'],
      ['a password as the second factor','pw-2fa-btn'],
      ['turning the second factor off','twofa-disable-btn'],
    ]) check('  ...and it holds ' + what, sec.includes(id));

    /* A <details> opens shut, so a panel labelled only "Security" answers nothing until it is opened. */
    check('the label carries the state, so it is readable while shut',
      /id="sec-state"/.test(PHTML) && /function securitySummary\(me\)/.test(PJS) && /'2FA on' : '2FA off'/.test(PJS));
    check('  ...and it is repainted whenever either half changes',
      (PJS.match(/securitySummary\(me\);/g) || []).length >= 2);
    check('  ...saying it in words, never only in colour', /no wallet yet/.test(PJS) && /sec-state-warn/.test(readFileSync(path.join(PUB, 'styles.css'), 'utf8')));

    check('the dashboard offers a way to reach it', /id="sec-jump-link"/.test(PHTML) && /href="#sec-security"/.test(PHTML));
    /* A link to a <details> scrolls to it and leaves it shut — from the reader's side, a link that did
       nothing. */
    check('  ...that actually opens it, rather than scrolling to a shut panel',
      /function openSecurity\(scroll\)/.test(PJS) && /d\.open = true;/.test(PJS));
    check('  ...including when the page is opened at that link directly', /location\.hash === '#sec-security'/.test(PJS));
    check('  ...and focus follows, for anyone who arrived by keyboard', /sum\.focus\(\{ preventScroll: true \}\)/.test(PJS));

    /* This page had a THIRD hand-rolled copy of the link flow, identical to AUTH.linkWallet — and being
       a copy, it missed what the shared one gained: landing the wallet on Robinhood Chain. */
    check('linking from this page goes through the one shared door',
      /AUTH\.connectWallet\(\{ note: 'Linking a wallet adds a new way to sign in/.test(PJS));
    check('  ...so the hand-rolled copy is gone', !/purpose=link&address=/.test(PJS));
    check('  ...while the page still repaints what only it has', /loadConnectedWallet\(\)/.test(PJS) && /loadGamify\(\)/.test(PJS));
  }

  /* ═══════════ 3. the whole market, one read-only way (owner, 2026-10-20) ═══════════ */
  {
    const entries = [...WALLET_C.matchAll(/\{ key: '([a-z0-9]+)', name: '([^']+)', emoji: '[^']+', re: \/[^/]+\/i,([^}]*)\}/g)].map((m) => ({ key: m[1], name: m[2], rest: m[3] }));
    const keys = entries.map((e) => e.key);
    check('the registry names the market: 31 wallets plus GMGN, every key unique', entries.length === 32 && new Set(keys).size === keys.length && keys.includes('gmgn'), entries.length + ' ' + keys.join(','));
    check('  ...every one with an official https download page', entries.every((e) => /get: 'https:\/\/[^']+'/.test(e.rest)));
    check('  ...the five that ship Robinhood Chain say so, and no other claims it', entries.filter((e) => /chain: true/.test(e.rest)).map((e) => e.key).sort().join(',') === 'coinbase,phantom,rabby,robinhood,uniswap');
    check('  ...none of the wallets that cannot connect here is listed (WalletConnect-only, bare hardware, shut down)', !keys.some((k) => ['kraken', 'ledger', 'exodus', 'ctrl', 'trezor', 'safe', 'argent', 'zengo'].includes(k)));
    /* the registry, run: what each wallet announces (EIP-6963 name + rdns) brands as itself and nothing else */
    const PROF_C = strip(readFileSync(path.join(PUB, 'profile.js'), 'utf8'));
    const KNOWN_SRC = /const KNOWN = \[([\s\S]*?)\n  \];/.exec(WALLET)[1];
    const KNOWN = new Function('location', 'return [' + KNOWN_SRC + '\n];')({ origin: 'https://x' });
    const knownFor = (name, rdns) => KNOWN.find((k) => k.re.test(name + ' ' + (rdns || ''))) || null;
    const announce = [['MetaMask', 'io.metamask', 'metamask'], ['Phantom', 'app.phantom', 'phantom'], ['Coinbase Wallet', 'com.coinbase.wallet', 'coinbase'], ['Trust Wallet', 'com.trustwallet.app', 'trust'],
      ['Rabby Wallet', 'io.rabby', 'rabby'], ['OKX Wallet', 'com.okex.wallet', 'okx'], ['Rainbow', 'me.rainbow', 'rainbow'], ['Robinhood Wallet', 'com.robinhood.wallet', 'robinhood'],
      ['Brave Wallet', 'com.brave.wallet', 'brave'], ['Crypto.com Onchain', 'com.crypto.wallet', 'cryptocom'], ['Crypto.com | DeFi Wallet', 'com.crypto.wallet', 'cryptocom'], ['Core', 'app.core.extension', 'core'],
      ['MEW wallet', 'com.mewwallet', 'mew'], ['Enkrypt', 'com.enkrypt', 'enkrypt'], ['Uniswap Extension', 'org.uniswap.app', 'uniswap'], ['Zerion', 'io.zerion.wallet', 'zerion'], ['Bitget Wallet', 'com.bitget.web3', 'bitget'],
      ['Binance Wallet', 'com.binance.wallet', 'binance'], ['Backpack', 'app.backpack', 'backpack'], ['Taho', 'xyz.taho.wallet', 'taho'], ['Talisman', 'xyz.talisman', 'talisman'], ['Keplr', 'app.keplr', 'keplr'], ['Frame', 'sh.frame', 'frame'],
      ['Nightly', 'app.nightly', 'nightly'], ['SafePal', 'com.safepal', 'safepal'], ['TokenPocket', 'pro.tokenpocket', 'tokenpocket'], ['MathWallet', 'org.mathwallet', 'mathwallet'], ['Coin98', 'coin98.com', 'coin98'],
      ['1inch Wallet', 'io.1inch.wallet', '1inch'], ['Ambire', 'com.ambire.wallet', 'ambire'], ['imToken', 'im.token.app', 'imtoken'], ['Magic Eden', 'io.magiceden.wallet', 'magiceden'], ['GMGN', 'ai.gmgn', 'gmgn'],
      // bystanders: wallets not listed must brand as nothing, never as a listed one
      ['Trustee Wallet', 'com.trusteeglobal', null], ['XDEFI Wallet', 'io.xdefi', null], ['Bitcoin.com Wallet', 'com.bitcoin.wallet', null], ['Ledger Live', 'com.ledger.live', null], ['Exodus', 'com.exodus', null]];
    const wrong = announce.filter(([n, r, want]) => ((knownFor(n, r) || {}).key || null) !== want).map(([n, r, want]) => n + '→' + ((knownFor(n, r) || {}).key || 'none') + ' (want ' + want + ')');
    check('  ...run against what each wallet announces, every one brands as itself and a bystander as nothing', !wrong.length, wrong.join(', '));
    const cross = KNOWN.filter((k) => KNOWN.some((o) => o !== k && k.re.test(o.name))).map((k) => k.key);
    check('  ...and no entry\'s pattern matches another entry\'s name', !cross.length, cross.join(','));
    check('  ...and a late announcement redraws a list only when the set changed, so a redraw never takes the focus',
      /if \(s !== last\) \{ last = s; renderList\(\); \}/.test(WALLET) && /if \(s !== last\) \{ last = s; render\(\); \}/.test(strip(HOME)));
    /* owner, 2026-10-20: "I don't see all the new wallets in the sign-up screen" — a browser with one wallet went straight to it */
    check('signing in, signing up or linking always shows the whole list (a browser with one wallet installed included)',
      /\} else if \(!\(opts && opts\.burn\)\) \{\n      chosen = selected \|\| remembered\(\);/.test(WALLET_C) && !/fast path/.test(WALLET_C));
    check('  ...two-factor and "confirm it\'s you" go straight only to an only wallet; with several installed the person picks (never a wallet linked a minute ago, again and again)',
      /if \(opts && opts\.choose\) \{\n[^\n]*\n[^\n]*\n      if \(all\.length === 1\) chosen = all\[0\];/.test(WALLET_C)
      && (AUTH_C.match(/WALLET\.connect\(\{ choose: true \}\)/g) || []).length === 2 && (PROF_C.match(/WALLET\.connect\(\{ choose: true \}\)/g) || []).length === 2
      && !/WALLET\.connect\(\)/.test(AUTH_C) && !/WALLET\.connect\(\)/.test(PROF_C));
    check('GMGN is in the main list wherever a wallet is being proved, and its row opens Burn Verification', /!detected\.has\(k\.key\) && \(!k\.burn \|\| pickOpts\.burn\)/.test(WALLET_C) && /if \(k\.burn\) \{[\s\S]{0,900}?toBurn\(k\.key\)/.test(WALLET_C)
      && /\{ key: 'phantom'[^\n]*\n(?:[^\n]*\n){0,3}\s+\{ key: 'gmgn'/.test(WALLET) && /burn: !!k\.burn/.test(WALLET_C));
    /* owner, 2026-11-24: "as intuitive as possible all the way through clicking the button to getting an account" — it was three
       tabs, each with its own two-button choice labelled three ways: six choices before anything happened */
    check('the sign-in dialog opens on the ways in, the same for new and returning people: Continue with wallet, Continue with email, any social sign-in, then Burn Verification',
      /<div id="pane-choose" class="auth-step">[\s\S]*?id="btn-wallet-signin"[^>]*>Continue with wallet 🦊<\/button>[\s\S]*?id="btn-email-go"[^>]*>Continue with email ✉️<\/button>[\s\S]*?id="oauth-row"[\s\S]*?id="btn-burn-alt"[^>]*>Burn Verification 🔥<\/button>[\s\S]*?<div id="pane-wallet" class="auth-step" hidden>/.test(AUTH)
      && /<div id="pane-burn" class="auth-step" hidden>/.test(AUTH) && /<div id="pane-email" class="auth-step" hidden>/.test(AUTH));
    check('  ...nothing asks "sign in or sign up?" before the wallet connects: no tabs, no wallet segment, the one press signs in or starts the account',
      !/role="tablist"|id="tab-|id="wseg-|auth-tab\b/.test(AUTH) && /const body = Object\.assign\(\{ address, signature, intent: fields \? 'signup' : 'signin' \}, fields \|\| \{\}\);/.test(AUTH_C)
      && /wBtn\.addEventListener\('click', async \(\) => \{\s*const status = q\('#wallet-status'\);\s*try \{ await walletProve\(status, null, false\); \}/.test(AUTH_C));
    check('  ...the same two labels everywhere: "Sign in" and "Create account" (no Log in, Sign up, I have an account or Create Account)',
      !/>Log in<|>Sign up<|I have an account|Create Account|Sign In 🚪/.test(AUTH_C) && />Sign in<\/button>/.test(AUTH) && />Create account<\/button>/.test(AUTH)
      && /b\.textContent = 'Sign in 🚪';\s*b\.setAttribute\('data-tip', '[^']{8,}'\);/.test(AUTH_C) && !/invite code or a wallet/.test(AUTH_C));
    check('  ...every step past the ways in has a Back to them (described), focused on the way it came from',
      (AUTH.match(/<button type="button" class="auth-back" data-back data-tip="[^"]{8,}">← Back<\/button>/g) || []).length === 3
      && /const cameFrom = \{ wallet: '#btn-wallet-signin', email: '#btn-email-go', burn: '#btn-burn-alt' \};/.test(AUTH_C));
    /* owner, 2026-10-22: "Fix the sign-up process for the burn verification so that its fluid" — one form, not three */
    check('  ...Burn Verification is one form: a new account (username, email, password twice) or a sign-in, plus the wallet, and one press',
      /<form id="burn-form" novalidate>/.test(AUTH) && /id="b-username"/.test(AUTH) && /id="b-pw2"/.test(AUTH) && /id="b-addr"/.test(AUTH) && /id="bseg-signup"[^>]*>Create account</.test(AUTH) && /id="bseg-login"[^>]*>Sign in</.test(AUTH)
      && /if \(!AUTH\.user && AUTH\._showBurnTab\) \{/.test(AUTH_C) && !/id="burn-join"|burnGo/.test(AUTH_C));
    check('  ...that press makes the account (or signs in), starts the hour — a sign-in handing over its password as "confirm it\'s you" — and opens the burn step on the wallet',
      /j = await api\('\/api\/auth\/register', \{ method: 'POST', body: \{ username: v\.username, email: v\.email, password: v\.pw \} \}\);/.test(AUTH_C)
      && /api\('\/api\/wallet\/burnproof\/start', \{ method: 'POST', body: Object\.assign\(\{ address: v\.address \}, bRegMode \? \{\} : \{ current: \{ password: v\.pw \} \}\) \}\)/.test(AUTH_C)
      && /await AUTH\.openBurnProof\(\{ from: 'signup', address: v\.address, error:/.test(AUTH_C));
    check('  ...without a ticket the ticket comes first, and the form carries on by itself after it with what was typed; a two-factor sign-in comes back to the burn step on its wallet',
      /if \(!g\.signedIn && !g\.access\) \{ setStatus\(bStatus, ''\); toTicket\(v\); return; \}/.test(AUTH_C) && /openInvite\(\{ then: resumeBurnForm \}\)/.test(AUTH_C)
      && /bq\('b-addr'\)\.value = p\.address;\s*burnSubmit\(\);/.test(AUTH_C) && /sessionStorage\.setItem\('jsi:burnproof-addr', v\.address\)/.test(AUTH_C) && /AUTH\.openBurnProof\(\{ from: 'resume', address \}\)/.test(AUTH_C));
    /* review, 2026-10-22 */
    check('  ...a spent code is said, never looped through the ticket; a taken @username is said before the ticket; what was typed waits half an hour at most',
      /if \(bRegMode && \(err\.code === 'need_invite' \|\| err\.code === 'need_tos'\)\) \{/.test(AUTH_C) && !/err\.code === 'code_spent'\)\) \{ setStatus\(bStatus/.test(AUTH_C)
      && /api\('\/api\/username-check\?u=' \+ encodeURIComponent\(v\.username\)\)/.test(AUTH_C) && /burnPendingT = setTimeout\(\(\) => \{ burnPending = null; \}, 30 \* 60e3\);/.test(AUTH_C));
    check('  ...a member whose wallet is proved can just sign in (the wallet optional), the form is emptied after, no older note reopens the step, an error takes the focus to its field, the toast says what happened',
      /if \(!\(v\.address === '' && !bRegMode\) && !\/\^0x\[0-9a-fA-F\]\{40\}\$\/\.test\(v\.address\)\)/.test(AUTH_C) && /for \(const id of \['b-username', 'b-email', 'b-pw', 'b-pw2', 'b-addr'\]\) \{ bq\(id\)\.value = '';/.test(AUTH_C)
      && /sessionStorage\.removeItem\('jsi:burnproof'\); sessionStorage\.removeItem\('jsi:burnproof-addr'\);/.test(AUTH_C) && /f\.setAttribute\('aria-invalid', 'true'\); f\.focus\(\);/.test(AUTH_C)
      && /'⚠️ Your hour couldn’t start yet — the reason is in the burn step\.'/.test(AUTH_C) && /id="b-addr" autocomplete="off" spellcheck="false" maxlength="64"/.test(AUTH));
    check('  ...the picker lists every wallet, none behind a toggle', /for \(const k of undetected\) footEl\.appendChild\(row\(k\)\);/.test(WALLET_C) && !/wc-more|showAll/.test(WALLET_C));
    check('  ...the wallet this browser used before is marked "Last used" and focused first', /<span class="wc-badge wc-last">Last used<\/span>/.test(WALLET_C) && /overlay\.querySelector\('\.wc-item\[data-last\]'\) \|\| overlay\.querySelector\('\.wc-item'\)/.test(WALLET_C));
    check('the sign-in and sign-up screen itself names the wallets that work here, from the same registry, every one a press away — the signing ones counted as such, GMGN apart',
      /<details class="w-works" id="w-works" hidden>/.test(AUTH_C) && /'Works with ' \+ signing\.length \+ ' wallets'/.test(AUTH_C) && /' by a burn'/.test(AUTH_C) && /<small>· by Burn Verification<\/small>/.test(AUTH_C) && /WALLET\.known\(\)/.test(AUTH_C));
    check('  ...but the home "Get a wallet" guide lists only wallets to get and connect: never GMGN', /\.filter\(\(k\) => !k\.burn\)\.map\(\(k, i\) => Object\.assign\(\{\}, k, \{ featured: i < 8 \}\)\)/.test(strip(HOME)) && !/verifies by a burn/.test(HOME));
    check('  ...a sign-up opened on Burn Verification stays on its own form, and the picker\'s GMGN row leaves the focus in that form (its first field)',
      /const to = opts\.tab === 'burn' \? 'burn' : opts\.tab === 'email' \? 'email' : opts\.username \? 'wallet' : 'choose';\s*if \(AUTH\._goStep\) AUTH\._goStep\(to\);/.test(AUTH_C)
      && /AUTH\._showBurnTab = \(\) => \{\s*if \(step === '2fa' \|\| step === 'confirm'\) return false;[^\n]*\n\s*goStep\('burn'\);[^\n]*\n\s*return true;/.test(AUTH_C)
      && /function goStep\(name\) \{ showStep\(name\); focusStep\(name\); \}/.test(AUTH_C));
    check('  ...the home guide shows the best-fitting eight first and the rest behind "Show all"',
      /const FEATURED = 8;/.test(WALLET_C) && /featured: i < FEATURED/.test(WALLET_C) && /k\.featured \|\| has\(k\) \|\| showAll/.test(strip(HOME)) && /'Show all ' \+ all\.length \+ ' wallets ▾'/.test(strip(HOME)));
    check('  ...and every entry goes through the one read-only path: no wallet SDK, no WalletConnect, no transaction', !/walletconnect|@walletconnect|sdk|eth_sendTransaction/i.test(WALLET_C));
  }

  /* ═══════════ 5. create-account ends on a wallet signature, not a trip back to the homepage ═══════════
     The last step closed the ticket, opened the sign-up dialog, and that dialog's "Create account" click
     trusted a cached "no ticket" from before the code was redeemed. It closed itself onto the homepage and
     reopened the ticket. The wallet was never asked to sign, so the only way through was an email. */
  {
    const INV = readFileSync(path.join(PUB, 'invite.js'), 'utf8');
    const INV_C = strip(INV);
    check('the wallet button cannot submit a form (a submit reloaded the page instead of signing); the name step\'s form is its own, and its submit is held',
      /<button type="button" class="btn btn-primary auth-go" id="btn-wallet-signin"/.test(AUTH) && /<form id="w-form" novalidate>/.test(AUTH)
      && /wForm\.addEventListener\('submit', async \(e\) => \{\s*e\.preventDefault\(\);/.test(AUTH_C));
    check('a sign-up the site opened (startJoin, or the ticket handing over) is trusted, so choosing Create account never bounces back to the ticket; a plain open is not',
      /openModal\(\);\s*joinTrusted = true;/.test(AUTH_C) && /if \(joinTrusted\) return;/.test(AUTH_C) && /AUTH\._resetModes = \(\) => \{ setRegMode\(false\); joinTrusted = false;/.test(AUTH_C)
      && !/signupTrust/.test(AUTH_C));
    check('connecting a wallet to finish sign-up re-reads the ticket before it would close, then still asks the wallet to sign',
      /const g = await gate\(true\);/.test(AUTH_C)
      && /openInvite\(\{ then: \(\) => AUTH\.openSignup\(\{ tab: 'wallet', fromTicket: true, username: fields\.username \}\) \}\)/.test(AUTH_C)
      && /setStatus\(status, 'Choose your wallet… 👛'\);\s*const \{ provider, address \} = await WALLET\.connect\(\{ burn: true \}\)/.test(AUTH_C));
    /* connect first: one picker and one signature, whichever way the name comes */
    check('a new wallet is asked for its @username in the same dialog, its proof carried over — naming the account costs no second signature',
      /if \(j\.needUsername\) \{[\s\S]{0,200}?pendingSignup = j\.signup; pendingAddr = address;[\s\S]{0,120}?paintWalletStep\(\);\s*showStep\('wallet'\);/.test(AUTH_C)
      && /if \(pendingSignup\) \{[\s\S]{0,200}?api\('\/api\/auth\/wallet\/signup', \{ method: 'POST', body: Object\.assign\(\{ signup: pendingSignup \}, fields\) \}\)/.test(AUTH_C)
      && (AUTH_C.match(/purpose=signin/g) || []).length === 1);
    check('  ...the name step shows the wallet it connected (short, the whole address in its title) and focuses the name',
      /addr\.textContent = proved \? pendingAddr\.slice\(0, 6\) \+ '…' \+ pendingAddr\.slice\(-4\) : '';/.test(AUTH_C) && /if \(proved\) addr\.title = pendingAddr;/.test(AUTH_C)
      && /const u = q\('#w-username'\); u\.focus\(\);/.test(AUTH_C));
    check('  ...an expired proof (401) starts again from the wallet, the name kept, the button ready — never a dead end',
      /if \(err\.status === 401 && pendingSignup\) \{\s*pendingSignup = null; pendingAddr = ''; paintWalletStep\(\);/.test(AUTH_C)
      && /wCreate\.textContent = proved \? 'Create my account ✨' : 'Connect wallet & create account 🦊';/.test(AUTH_C));
    check('  ...a closed picker or a declined signature is no error, and an answer for an attempt already left behind (Back, a reset) changes nothing',
      /setStatus\(status, err\.message === 'cancelled' \? '' : /.test(AUTH_C) && /if \(err\.message === 'cancelled'\) \{ setStatus\(status, ''\); return; \}/.test(AUTH_C)
      && /const run = \+\+wRun;/.test(AUTH_C) && /if \(moved\(\)\) return;   \/\/ a cancel or a refusal/.test(AUTH) && /if \(from === 'wallet'\) \{ wRun\+\+; pendingSignup = null; pendingAddr = ''; \}/.test(AUTH_C));
    check('  ...an error is said beside the button, and the focus goes to the field it is about (its fold opened)',
      /function fieldFail\(status, msg, field, fallback\) \{[\s\S]{0,400}?fold\.open = true;[\s\S]{0,200}?f\.setAttribute\('aria-invalid', 'true'\); f\.focus\(\);/.test(AUTH_C)
      && /<p class="modal-note auth-status" id="w-create-status" aria-live="polite"><\/p>/.test(AUTH) && /<p class="modal-note auth-status" id="email-status" aria-live="polite"><\/p>/.test(AUTH));
    check('  ...an email sign-up types its new password twice, as the other two sign-up forms do',
      /id="f-password2" type="password" autocomplete="new-password"/.test(AUTH) && /if \(v\.pw !== v\.pw2\) throw fErr\('the two passwords don’t match', 'f-password2'\);/.test(AUTH_C));
    check('a failed re-read does not wipe a ticket already confirmed',
      /catch \{ if \(!gateState\) gateState = \{ access: false, signedIn: false \}; \}/.test(AUTH_C));
    check('the last step of create-account is a read-only wallet sign-in, and an email is optional',
      /id="inv-join"[^>]*>Sign in with wallet — read-only/.test(INV) && /An email is optional/.test(INV)
      && /id="inv-join-emailbtn"/.test(INV) && /Use email instead/.test(INV));
    /* SU-1 (review of #7, 2026-11-16). The order above used to be the other way round, and this suite asserted it: the
       dialog opened over the ticket remembered the ticket's scroll lock as the page's own and put it back when it closed —
       every new member's page was left unable to scroll. tests/ticketjoin.mjs walks all four hand-offs in a browser. */
    check('that step closes itself, THEN opens the sign-up dialog already asking the wallet to sign (nothing awaits between)',
      /close\(\);\s*if \(window\.AUTH && AUTH\.openSignup\) \{\s*AUTH\.openSignup\(\{[^}]*?connect: true/.test(INV_C));
    check('  ..."Use email instead" too, and Burn Verification\'s Continue',
      /close\(\);\s*if \(window\.AUTH && AUTH\.openSignup\) AUTH\.openSignup\(\{ tab: 'email', fromTicket: true/.test(INV_C)
      && /close\(\);\s*try \{ fn\(\); \} catch \{\}/.test(INV_C));
    check('  ...no hand-off closes the ticket after the dialog is up, and close() has no "dialog already up" exception left',
      !/AUTH\.open\(\);\s*close\(\);/.test(INV_C) && !/fn\(\); \} catch \{\}\s*close\(\);/.test(INV_C) && !/authUp/.test(INV_C)
      && /stopScreen\(\);\s*if \(releaseTrap\) \{ releaseTrap\(\); releaseTrap = null; \}\s*if \(lastFocus && lastFocus\.focus\) \{ try \{ lastFocus\.focus\(\); \} catch \{\} \}/.test(INV_C));
    check('a sign-up already in progress (burn) still continues, instead of being sent through the wallet form',
      /if \(typeof afterJoin === 'function'\)/.test(INV_C) && /fn\(\);/.test(INV_C));

    /* SU-2: the press on the ticket IS the sign-in panel's button, pressed at once — so the panel's terms line and its
       "two-factor right after" box (read the instant the button is pressed) have to be on the ticket's step. */
    check('the last step says what making an account means (18 or over, the Terms and the Privacy policy), as the sign-in panel does',
      /<p class="inv-note" id="inv-join-terms">Creating an account means you are 18 or over and accept the <a href="\/terms"[^>]*data-tip="[^"]{8,}">Terms<\/a> and the <a href="\/privacy"[^>]*data-tip="[^"]{8,}">Privacy policy<\/a>\.<\/p>/.test(INV));
    check('  ...and has the "Set up two-factor right after (optional)" box, carried into the dialog by both hand-offs',
      /<label class="w-opt" id="inv-join-2fa-opt"><input type="checkbox" id="inv-join-2fa"> Set up two-factor right after <span class="f-hint">\(optional\)<\/span><\/label>/.test(INV)
      && /setup2fa: !!\(\$\('inv-join-2fa'\) && \$\('inv-join-2fa'\)\.checked\)/.test(INV_C) && (INV_C.match(/setup2fa: f\.setup2fa/g) || []).length === 2);
    check('  ...which the dialog sets on its own boxes BEFORE its button is pressed (that press reads #w-2fa in the same instant)',
      /if \(opts\.setup2fa !== undefined\) \{\s*for \(const id of \['w-2fa', 'f-2fa'\]\) \{ const b = modal\.querySelector\('#' \+ id\); if \(b\) b\.checked = !!opts\.setup2fa; \}\s*\}[\s\S]*?if \(opts\.connect\) \{\s*const go = modal\.querySelector\(opts\.username \? '#w-create' : '#btn-wallet-signin'\);\s*if \(go\) go\.click\(\);/.test(AUTH_C)
      && /const status = q\('#w-create-status'\);\s*const setup2fa = q\('#w-2fa'\)\.checked;/.test(AUTH_C) && /q\('#w-2fa'\)\.checked = false; q\('#f-2fa'\)\.checked = false;/.test(AUTH_C));

    /* SU-4: a hidden panel's fields are ALL disabled, or show() focuses one of them and the focus lands nowhere */
    check('the burn continuation disables every field of the hidden panel, so focus starts on Continue',
      /if \(panel\) panel\.querySelectorAll\('input'\)\.forEach\(\(i\) => \{ i\.disabled = cont; \}\);/.test(INV_C) && !/if \(user\) user\.disabled = cont;/.test(INV_C));
    /* SU-5 */
    const INV_CSS = readFileSync(path.join(PUB, 'invite.css'), 'utf8');
    check('the "Add an email & password" toggle and the two-factor box are 44px touch targets (the toggle keeps its triangle)',
      /#inv-join-extra summary \{[^}]*min-height: 44px;[^}]*padding-block: 0\.55rem;/.test(INV_CSS) && !/#inv-join-extra summary \{[^}]*display:/.test(INV_CSS)
      && /#inv-join-panel \.w-opt \{[^}]*min-height: 44px;/.test(INV_CSS));
    /* owner, 2026-12-04: "make the default sign-in wallet the RobinHood wallet" */
    const RH_C = (/function isRH\(v\) \{[^\n]*\}/.exec(WALLET_C) || [''])[0];
    let isRH = () => null;
    try { isRH = new Function('RH_RDNS', RH_C + '\nreturn isRH;')((/const RH_RDNS = '([^']+)';/.exec(WALLET_C) || [])[1]); } catch (e) { check('isRH could be lifted out and run', false, e.message); }
    check('Robinhood Wallet is the default: known by the rdns it registered (com.robinhood.wallet) or its isRobinhoodMobileWallet flag, never by a name alone',
      isRH({ info: { rdns: 'com.robinhood.wallet', name: 'Robinhood Wallet' }, provider: {} }) === true && isRH({ info: { rdns: 'legacy:Browser Wallet' }, provider: { isRobinhoodMobileWallet: true } }) === true
      && isRH({ info: { rdns: 'io.metamask', name: 'Robinhood Wallet' }, provider: { isMetaMask: true } }) === false && isRH(null) === false);
    check('  ...an old-style provider with the flag is named Robinhood Wallet', /const legacyName = eth\.isRobinhoodMobileWallet \? 'Robinhood Wallet'/.test(WALLET_C) && /const nm = p\.isRobinhoodMobileWallet \? 'Robinhood Wallet'/.test(WALLET_C));
    check('  ...it sorts first, ahead of the registry order', /\.sort\(\(a, b\) => \(isRH\(b\) - isRH\(a\)\) \|\| \(knownRank\(a\.info\) - knownRank\(b\.info\)\)\)/.test(WALLET_C));
    check('  ...its row is marked the default and takes the focus before the wallet used last',
      /if \(rh\) b\.setAttribute\('data-default', ''\);/.test(WALLET_C) && /const first = overlay\.querySelector\('\.wc-item\[data-default\]'\) \|\| overlay\.querySelector\('\.wc-item\[data-last\]'\)/.test(WALLET_C));
    check('  ...the other wallets follow under "Other wallets"', (WALLET_C.match(/sub\.textContent = 'Other wallets'/g) || []).length === 2);
    check('  ...not in this browser: "Get" (its official page) on a computer, "Open" (its app link, with this page\'s link copied) on a phone, at the top and not again below',
      /if \(!rhHere\) \{[\s\S]{0,400}?get\.href = RH\.get; get\.target = '_blank';/.test(WALLET_C) && /open\.href = RH\.app;/.test(WALLET_C) && /navigator\.clipboard\.writeText\(location\.href\)/.test(WALLET_C)
      && /k\.key !== 'robinhood' && !detected\.has\(k\.key\)/.test(WALLET_C) && /app: 'robinhood-wallet:\/\/'/.test(WALLET_C));
    check('  ...and with no other wallet in this browser, the "no wallet" line goes after its row, never over it',
      /listEl\.insertAdjacentHTML\('beforeend', '<p class="wc-empty">No other wallet detected/.test(WALLET_C) && !/listEl\.innerHTML = '<p class="wc-empty">/.test(WALLET_C));
    /* SU-6 */
    check('closing the ticket empties its password fields and its "Opening your wallet…" line',
      /function close\(\) \{[\s\S]*?for \(const id of \['inv-join-pw', 'inv-join-pw2'\]\) \{ const i = \$\(id\); if \(i\) i\.value = ''; \}\s*const je = \$\('inv-join-err'\); if \(je\) je\.textContent = '';[\s\S]*?jsi:modalclose/.test(INV_C));
    /* SU-7 */
    check('"Use email instead" says what it does (it opens the form; Create account there makes the account)',
      /id="inv-join-emailbtn" type="button" data-tip="Opens the email sign-up form with what you typed here — you press Create account there">Use email instead</.test(INV)
      && !/Makes the account with an email and a password instead/.test(INV));
    check('  ...and the dialog moves focus to the step it opened on, its first empty field or its button (openModal focused the wallet button before)',
      /if \(AUTH\._goStep\) AUTH\._goStep\(to\);/.test(AUTH_C)
      && /const empty = \[\.\.\.pane\.querySelectorAll\('input\.addr-input'\)\]\.find\(\(el\) => shown\(el\) && !el\.value\);\s*const target = empty \|\| pane\.querySelector\('\.auth-go'\);/.test(AUTH_C)
      && /password2: f\.password2/.test(INV_C));
  }

  /* ═══════════ 6. no Reown, no WalletConnect: nothing the site serves, runs or installs reaches them (owner, 2026-12-28) ═══════════
     "The reown app was compromised. Remove access to reown and make sure our wallet connect feature is safe and secure
     without any access to reown." Signing in with a wallet is the injected, read-only way and nothing else (sections 1 and 3):
     an extension, or the page inside a wallet app's own browser. A QR pairing needs Reown's relay and a Reown project, so it
     is not offered. The prose that says such wallets cannot connect stays: it is true, and it names no host and no package. */
  {
    const NO = /reown\.com|walletconnect\.(?:com|org|network)|relay\.walletconnect|web3modal|@walletconnect\/|@reown\/|appkit|wc_project_id|walletconnect-\d/i;
    const TEXT = /\.(?:js|mjs|html|css|json|txt|xml|svg|webmanifest|map)$/;
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : TEXT.test(e.name) ? [path.join(dir, e.name)] : []));
    const served = [...walk(PUB), ...walk(path.join(ROOT, 'lib')), path.join(ROOT, 'server.js'), path.join(ROOT, '.env.example')];
    const named = served.filter((f) => NO.test(readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
    check('nothing the site serves or runs names a Reown or WalletConnect host, package or project (every page, script and style, the server, lib/, the example settings)',
      served.length > 200 && !named.length, served.length + ' files; named in: ' + named.join(', '));
    const PKG = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const LOCK = JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
    const installs = [...Object.keys({ ...PKG.dependencies, ...PKG.devDependencies, ...PKG.optionalDependencies }), ...Object.keys(LOCK.packages || {})];
    const bad = installs.filter((n) => /walletconnect|reown|web3modal|appkit/i.test(n));
    check('  ...none is installed: no dependency, direct or pulled in by another, carries their name', installs.length > 4 && !bad.length, bad.join(', '));
    check('  ...no copy of their client sits in the site\'s folder (public/vendor/walletconnect)', !existsSync(path.join(PUB, 'vendor', 'walletconnect')));
    const csp = SRC.slice(SRC.indexOf('"default-src \'self\'"'), SRC.indexOf('"object-src \'none\'"'));
    check('  ...and the policy the server sends lets a page talk only to this site, the chain\'s public node and Cloudflare\'s analytics report (Google Analytics\' hosts only when the owner sets its id): no relay, no hidden frame',
      csp.length > 200 && /"connect-src 'self' https:\/\/rpc\.mainnet\.chain\.robinhood\.com https:\/\/cloudflareinsights\.com" \+ \(GA_ID \? /.test(csp) && !/wss:/.test(csp) && !NO.test(csp), csp.length + ' chars');
    check('  ...the live check asks the same of the address it is pointed at, after every deploy',
      /no Reown or WalletConnect host is allowed by the policy/.test(readFileSync(path.join(ROOT, 'scripts', 'live-check.mjs'), 'utf8')));
  }
} catch (e) {
  console.error('ERROR', e.message, e.stack && e.stack.split('\n').slice(1, 3).join('\n'));
}

let pass = 0;
for (const [n, ok, extra] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  [' + extra + ']' : '')); if (ok) pass++; }
console.log(`\n${pass}/${results.length} passed`);
