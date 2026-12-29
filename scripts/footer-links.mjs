#!/usr/bin/env node
/* ===== The footer's list of pages: one list, on every page (owner, 2026-12-28) =====
   "Make sure all links are in the footer." The list used to be typed into each page by hand, so it drifted: 18 of the
   site's pages were in it, Paper Trading only on its own page, and Data API, Messages, Rocketize and Terms on none; the
   Privacy Policy, the Terms and the admin page had no footer at all.

   The list is lib/footlinks.js. This file writes it into the pages: every page's footer carries exactly it, A to Z by
   the name each link shows:
     node scripts/footer-links.mjs            says which pages differ from the list (exit 1 if any does)
     node scripts/footer-links.mjs --write    rewrites each page's block to the list
   tests/footer.mjs holds every page to it, so a page added to the site is added here once and nowhere else.

   What is in it: every page a visitor can open from the menu, the account menu, the home page's tiles or another footer.
   How to Buy, Rocketize, Swap and Tokens are sections of the home page with addresses of their own, so they are here too.
   What is not: a page that is hidden for now (Send Dex names itself in its own footer only), pages that need a name or a
   number in the address (a member's wall, one community, one squad), and the two pages only an admin is told about. The
   signed-in member's own wall and the admin's two pages join the list in the browser (auth.js), where they fall in the
   alphabet.

   In each page the list sits above the small print, so the last thing on a page is its small print: a narrow, centred
   block that leaves both bottom corners to the pinned controls (styles.css, "the page ends where the footer ends"). */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUB = path.join(ROOT, 'public');

export const { FOOT_LINKS } = createRequire(import.meta.url)(path.join(ROOT, 'lib', 'footlinks.js'));   // the list itself: the server writes it too
/* a hidden page still names itself in its own footer, where it falls in the alphabet */
export const OWN_EXTRA = { 'dex.html': ['Send Dex', '/dex'] };
/* the address each page file answers at, when that address is in the list: its link is marked as the page you are on */
export const OWN_HREF = {
  'about.html': '/about', 'arcade.html': '/arcade', 'communities.html': '/communities', 'data.html': '/data', 'developers.html': '/developers',
  'dex.html': '/dex', 'index.html': '/', 'market.html': '/market', 'messages.html': '/messages', 'newpairs.html': '/newpairs', 'paper.html': '/paper',
  'privacy.html': '/privacy', 'profile.html': '/profile', 'sendygg.html': '/sendygg', 'support.html': '/support', 'terms.html': '/terms',
  'tracker.html': '/tracker', 'wall.html': '/wall', 'watchlist.html': '/watchlist', 'whitepaper.html': '/whitepaper',
};
export const byName = (a, b) => a[0].localeCompare(b[0], 'en', { sensitivity: 'base' });
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** the links of one page's footer, in order: [name, address, is this the page itself] */
export function footLinks(file) {
  const list = FOOT_LINKS.concat(OWN_EXTRA[file] ? [OWN_EXTRA[file]] : []).sort(byName);
  return list.map(([name, href]) => [name, href, OWN_HREF[file] === href]);
}
/** the block as it is written into a page, at that page's indent */
export function footBlock(file, indent = '  ') {
  const rows = footLinks(file).map(([name, href, own]) => `${indent}  <a href="${href}"${own ? ' aria-current="page"' : ''}>${esc(name)}</a>`);
  return `${indent}<div class="nav-foot" role="navigation" aria-label="All pages">\n${rows.join('\n')}\n${indent}</div>`;
}
const BLOCK = /[ \t]*<div class="nav-foot"[^>]*>[\s\S]*?<\/div>/;
const FINE = /[ \t]*<p class="fine">[\s\S]*?<\/p>/;
/** a page's text with its footer set right: the list as written here, above the small print. null: the page has no list. */
export function fixed(file, html) {
  const foot = /<footer[^>]*>[\s\S]*?<\/footer>/.exec(html);
  if (!foot || !BLOCK.test(foot[0])) return null;
  let f = foot[0].replace(BLOCK, '\u0000');
  const fine = FINE.exec(f);
  if (fine && fine.index > f.indexOf('\u0000')) f = f.replace('\u0000', footBlock(file));                              // already above it: in place
  else if (fine) f = f.replace(/\n?\u0000/, '').replace(FINE, (m) => footBlock(file) + '\n' + m);                      // below it: move it up
  else f = f.replace('\u0000', footBlock(file));
  return html.slice(0, foot.index) + f + html.slice(foot.index + foot[0].length);
}
export const pages = () => readdirSync(PUB).filter((f) => f.endsWith('.html')).sort();

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const write = process.argv.includes('--write');
  const off = [], none = [];
  for (const file of pages()) {
    const p = path.join(PUB, file), html = readFileSync(p, 'utf8'), want = fixed(file, html);
    if (want === null) { none.push(file); continue; }
    if (want !== html) { off.push(file); if (write) writeFileSync(p, want); }
  }
  console.log(`${FOOT_LINKS.length} links · ${pages().length - none.length} pages carry the list · no footer list: ${none.join(', ') || 'none'}`);
  console.log(off.length ? (write ? 'rewrote: ' : 'differ from the list: ') + off.join(', ') : 'every page matches the list');
  process.exit(off.length && !write ? 1 : 0);
}
