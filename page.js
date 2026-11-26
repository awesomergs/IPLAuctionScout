// ============================================================
// IPL Auction Scout — page.js
// Everything that reads 11auction's auction screen lives here, so
// when the site's markup changes there is one file to fix.
//
// The player name / role selectors in content.js came from a real
// room. Everything in THIS file was written against the public demo
// on the 11auction homepage, so treat each lookup as a best guess
// and check it in a live room (see the GUESS notes).
// ============================================================

const Page = (() => {
  const OWN_PANEL_ID = 'ipl-scout-panel';
  const RETRY_MS = 1000; // after a miss, look again on the next poll
  const cache = {}; // key -> { el, missAt }

  // ---------- money ----------

  // "₹9.75 Cr", "₹100Cr", "₹25L", "9.75 Crore", "50 Lakh" -> amount in lakhs.
  // A rupee amount with no unit is read as crore.
  function parseMoney(text) {
    if (!text) return null;
    const t = String(text).replace(/,/g, '');
    let m = t.match(/₹\s*(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|l)?(?![a-z])/i);
    if (!m) m = t.match(/(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|l)(?![a-z])/i);
    if (!m) return null;
    const n = parseFloat(m[1]);
    const unit = (m[2] || 'cr').toLowerCase();
    return Math.round(unit.startsWith('c') ? n * 100 : n);
  }

  function formatMoney(lakhs) {
    if (lakhs == null || isNaN(lakhs)) return '—';
    if (lakhs <= 0) return '₹0';
    if (lakhs >= 100) return `₹${+(lakhs / 100).toFixed(2)} Cr`;
    return `₹${lakhs} L`;
  }

  // ---------- generic lookups ----------

  function isOurs(el) {
    return !!el?.closest?.('#' + OWN_PANEL_ID);
  }

  // First element whose own text matches `regex`. Walks text nodes,
  // which is much cheaper than reading innerText on every div.
  function findTextEl(regex, root = document.body) {
    if (!root) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (isOurs(parent)) return NodeFilter.FILTER_REJECT;
        return regex.test(node.nodeValue.trim()) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    const node = walker.nextNode();
    return node ? node.parentElement : null;
  }

  // Cached lookup: reuse the element while it is still on the page,
  // and only search again every few seconds after a miss.
  function cached(key, finder) {
    const c = cache[key] || (cache[key] = { el: null, missAt: 0 });
    if (c.el && c.el.isConnected) return c.el;
    c.el = null;
    if (Date.now() - c.missAt < RETRY_MS) return null;
    c.el = finder();
    if (!c.el) c.missAt = Date.now();
    return c.el;
  }

  function lines(el) {
    return (el?.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
  }

  // ---------- teams list ----------
  // GUESS (homepage demo): a "Teams" heading over one row per manager,
  // each row holding the name, purse ("₹100Cr") and squad ("0/11").

  const SQUAD_RE = /(\d+)\s*\/\s*(\d+)/;
  const looksLikeTeamRow = el => {
    const t = el.innerText || '';
    return t.includes('₹') && SQUAD_RE.test(t) && t.length < 200;
  };

  function findTeamRows(container) {
    const lis = Array.from(container.querySelectorAll('li')).filter(li => !isOurs(li) && looksLikeTeamRow(li));
    if (lis.length >= 2) return lis;
    // No list items: take the first element whose children all look like rows.
    const queue = [container];
    for (let i = 0; i < queue.length && i < 300; i++) {
      const el = queue[i];
      const kids = Array.from(el.children).filter(k => !isOurs(k));
      const rows = kids.filter(looksLikeTeamRow);
      if (rows.length >= 2 && rows.length >= kids.length - 1) return rows;
      queue.push(...kids);
    }
    return [];
  }

  function teamsContainer() {
    return cached('teams', () => {
      let el = findTextEl(/^teams$/i);
      for (let i = 0; el && i < 5; i++, el = el.parentElement) {
        if (findTeamRows(el).length >= 2) return el;
      }
      return null;
    });
  }

  function parseTeamRow(row, managerName) {
    const ls = lines(row);
    const text = ls.join(' ');
    const name = ls.find(l => !l.includes('₹') && !SQUAD_RE.test(l) && !/^(squad|leading|you are leading)$/i.test(l)) || '?';
    const squad = text.match(SQUAD_RE);
    const me = (managerName || '').trim().toLowerCase();
    return {
      name,
      purse: parseMoney(ls.find(l => l.includes('₹')) || text),
      count: squad ? +squad[1] : null,
      max: squad ? +squad[2] : null,
      isYou: /^you$|\(you\)/i.test(name) || (!!me && name.toLowerCase() === me),
      leading: /leading/i.test(text),
    };
  }

  function readTeams(managerName) {
    const c = teamsContainer();
    if (!c) return [];
    return findTeamRows(c).map(r => parseTeamRow(r, managerName));
  }

  // ---------- current lot ----------

  // GUESS (homepage demo): "Base" label beside the price, e.g. "Base ₹2 Cr".
  function readBase() {
    const label = cached('base', () => findTextEl(/^base(\s+price)?\b/i));
    if (!label) return null;
    return parseMoney(label.textContent) ?? parseMoney(label.parentElement?.innerText);
  }

  // GUESS (homepage demo): "Current bid" label; the amount is an animated
  // digit reel whose aria-label holds the clean value ("₹9.75 Cr").
  function readBid() {
    const label = cached('bid', () => findTextEl(/^current bid$/i));
    if (!label) return null;
    let block = label.parentElement;
    for (let i = 0; block && i < 3; i++, block = block.parentElement) {
      const aria = block.querySelector('[aria-label*="₹"]');
      if (aria) return parseMoney(aria.getAttribute('aria-label'));
    }
    // Fallback: the first money line after the label.
    const ls = lines(label.parentElement?.parentElement);
    const idx = ls.findIndex(l => /^current bid$/i.test(l));
    for (const l of ls.slice(idx + 1)) {
      const v = parseMoney(l);
      if (v != null) return v;
    }
    return null;
  }

  // GUESS (homepage demo): "Tushar is leading" / "You are leading".
  function readLeader() {
    const el = cached('leader', () => findTextEl(/\b(is|are) leading$/i));
    const m = el?.textContent.trim().match(/^(.+?)\s+(?:is|are)\s+leading$/i);
    return m ? m[1] : '';
  }

  function roomKey() {
    return location.pathname.replace(/\/+$/, '') || '/';
  }

  return { parseMoney, formatMoney, readTeams, readBase, readBid, readLeader, roomKey };
})();
