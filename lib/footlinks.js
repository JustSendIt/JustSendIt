'use strict';
/* ===== The footer's list of pages: one list, on every page (owner, 2026-12-28) =====
   "Make sure all links are in the footer." Every page a visitor can open by a link, A to Z by the name its link shows:
   every page file the site serves at /<name>, and the home page's four sections that have addresses of their own
   (How to Buy, Rocketize, Swap, Tokens). Not in it: a page hidden for now (lib/routes.js HIDDEN), pages that need a name
   or a number in the address (a member's wall, one community, one squad), and the two pages only the admin is told about.
   scripts/footer-links.mjs writes this list into every page file, the server writes it under its own "page not found"
   (server.js notFoundPage), and tests/footer.mjs holds both, and the site's table of pages, to it: a page added to the
   site is added here once and nowhere else. */
const FOOT_LINKS = [
  ['About', '/about'], ['Arcade', '/arcade'], ['Communities', '/communities'], ['Data API', '/data'], ['Developers', '/developers'],
  ['Home', '/'], ['How to Buy', '/guide'], ['Market Data', '/market'], ['Messages & Frens', '/messages'], ['My Profile', '/profile'],
  ['Paper Trading', '/paper'], ['Privacy', '/privacy'], ['Rocketize', '/rocketize'], ['Scanner', '/newpairs'], ['Send Wall', '/wall'],
  ['Sendy.GG', '/sendygg'], ['Support', '/support'], ['Swap', '/swap'], ['Terms', '/terms'], ['Tokens', '/tokens'],
  ['Wallet Tracker', '/tracker'], ['Watchlist', '/watchlist'], ['White Paper', '/whitepaper'],
];
module.exports = { FOOT_LINKS };
