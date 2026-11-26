// ============================================================
// IPL Auction Scout — room.js
// Purse planner, rival needs, watchlist and sold/unsold log.
// Reads the page through page.js and draws into the panes that
// content.js builds. Needs no API key and makes no API calls.
// ============================================================

const Room = (() => {
  const KEYS = { settings: 'scoutSettings', watch: 'scoutWatchlist', logPrefix: 'scoutLog:' };
  const DEFAULT_SETTINGS = { managerName: '', minPrice: 20 }; // minPrice in lakhs
  const FALLBACK_SQUAD = 11;
  const END_AFTER_EMPTY_TICKS = 3; // ~4.5s with no player on the block ends the lot

  let settings = { ...DEFAULT_SETTINGS };
  let watchlist = []; // [{ key, name, target }]  target in lakhs or null
  let log = {};       // key -> { name, role, base, status, price, buyer, at }
  let logKey = '';
  let lot = null;     // player currently on the block
  let emptyTicks = 0;
  const lastDrawn = {};

  // ---------- helpers ----------

  const money = l => Page.formatMoney(l);

  function normName(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // Exact match, or same surname and same first initial ("V Kohli" ~ "Virat Kohli").
  function sameName(a, b) {
    const x = normName(a), y = normName(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const xs = x.split(' '), ys = y.split(' ');
    return xs.length > 1 && ys.length > 1 &&
      xs[xs.length - 1] === ys[ys.length - 1] && xs[0][0] === ys[0][0];
  }

  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return node;
  }

  function g(id) { return document.getElementById(id); }

  // Only touch the DOM when what we'd draw has changed (keeps scroll and focus).
  function draw(id, signature, build) {
    const host = g(id);
    if (!host) return;
    if (lastDrawn[id] === signature && host.childNodes.length) return;
    lastDrawn[id] = signature;
    host.replaceChildren(build());
  }

  function save(obj) {
    try { chrome.storage.local.set(obj); } catch (_) { /* extension reloaded */ }
  }

  // Max you can bid now and still fill every remaining slot at the minimum price.
  function maxBid(team) {
    const max = team.max || FALLBACK_SQUAD;
    if (team.purse == null || team.count == null) return null;
    const slots = max - team.count;
    if (slots <= 0) return 0;
    return Math.max(0, team.purse - (slots - 1) * settings.minPrice);
  }

  function roleShort(label) {
    const r = typeof resolveRole === 'function' ? resolveRole(null, label) : 'bat';
    return { bat: 'BAT', bowl: 'BOWL', all: 'AR', wk: 'WK' }[r];
  }

  // ---------- storage ----------

  function load(cb) {
    logKey = KEYS.logPrefix + Page.roomKey();
    chrome.storage.local.get([KEYS.settings, KEYS.watch, logKey], res => {
      settings = { ...DEFAULT_SETTINGS, ...(res[KEYS.settings] || {}) };
      watchlist = res[KEYS.watch] || [];
      log = res[logKey] || {};
      cb && cb();
    });
  }

  function watchEntry(name) {
    return watchlist.find(w => sameName(w.name, name)) || null;
  }

  function addWatch(name, target) {
    name = (name || '').trim();
    if (!name) return;
    const existing = watchEntry(name);
    if (existing) existing.target = target;
    else watchlist.push({ key: normName(name), name, target });
    save({ [KEYS.watch]: watchlist });
    renderAll(true);
  }

  function removeWatch(key) {
    watchlist = watchlist.filter(w => w.key !== key);
    save({ [KEYS.watch]: watchlist });
    renderAll(true);
  }

  // ---------- sold / unsold tracking ----------

  function endLot() {
    if (!lot || !lot.name) return;
    const key = normName(lot.name);
    const sold = !!lot.leader;
    // A sold player can flash back on screen after the hammer; never let
    // that second sighting turn a recorded sale into "unsold".
    if (!sold && log[key]?.status === 'sold') { lot = null; return; }
    log[key] = {
      name: lot.name,
      role: lot.role,
      base: lot.base,
      status: sold ? 'sold' : 'unsold',
      price: sold ? lot.bid : null,
      buyer: sold ? lot.leader : '',
      at: Date.now(),
    };
    save({ [logKey]: log });
    lot = null;
  }

  function trackLot(player, base, bid, leader) {
    if (!player.name) {
      if (lot && ++emptyTicks >= END_AFTER_EMPTY_TICKS) endLot();
      return;
    }
    emptyTicks = 0;
    if (!lot || lot.name !== player.name) {
      endLot();
      // Ignore the leader on the first tick: it can still be the last lot's.
      lot = { name: player.name, role: player.role, base, bid: null, leader: '', ticks: 0 };
    }
    lot.ticks++;
    if (base != null) lot.base = base;
    if (lot.ticks > 1 && leader) {
      lot.leader = leader;
      if (bid != null) lot.bid = bid;
    }
  }

  // ---------- rendering ----------

  let snapshot = { player: {}, base: null, bid: null, leader: '', teams: [] };

  function renderBanner() {
    const { player, bid } = snapshot;
    const w = player.name ? watchEntry(player.name) : null;
    const sig = JSON.stringify([w?.key, w?.target, bid]);
    const host = g('sp-banner');
    if (!host) return;
    host.style.display = w ? 'block' : 'none';
    draw('sp-banner', sig, () => {
      if (!w) return el('span');
      const over = w.target != null && bid != null && bid > w.target;
      host.className = 'sp-banner' + (over ? ' over' : '');
      const parts = ['★ On your watchlist'];
      if (w.target != null) parts.push(`target ${money(w.target)}`);
      if (bid != null) parts.push(`bid ${money(bid)}`);
      return el('span', null, parts.join(' · '), over ? ' · over target' : '');
    });
  }

  function renderRoom() {
    const { teams, bid, leader } = snapshot;
    const me = teams.find(t => t.isYou);
    const rivals = teams.filter(t => t !== me);
    const myBuys = Object.values(log).filter(e => e.status === 'sold' &&
      (/^you$/i.test(e.buyer) || (settings.managerName && sameName(e.buyer, settings.managerName))));
    const sig = JSON.stringify([teams, bid, leader, settings, myBuys.length]);

    draw('sp-room-body', sig, () => {
      if (!teams.length) {
        return el('div', { class: 'sp-hint' }, 'Teams list not found on this page yet. It appears once you are in an auction room.');
      }
      const frag = document.createDocumentFragment();
      const add = (...nodes) => frag.append(...nodes.filter(Boolean));

      // Your plan
      if (me) {
        const max = me.max || FALLBACK_SQUAD;
        const slots = me.count != null ? max - me.count : null;
        const mb = maxBid(me);
        const after = bid != null && me.purse != null && slots > 0 ? me.purse - bid : null;
        add(
          el('div', { class: 'sp-section-lbl' }, 'Your purse'),
          el('div', { class: 'sp-stat-grid' },
            el('div', { class: 'sp-stat-box' }, el('div', { class: 'sp-sv' }, money(me.purse)), el('div', { class: 'sp-sl' }, 'Purse')),
            el('div', { class: 'sp-stat-box' }, el('div', { class: 'sp-sv neutral' }, me.count != null ? `${me.count}/${max}` : '—'), el('div', { class: 'sp-sl' }, 'Squad')),
            el('div', { class: 'sp-stat-box' }, el('div', { class: 'sp-sv good' }, money(mb)), el('div', { class: 'sp-sl' }, 'Max bid')),
          ),
          el('div', { class: 'sp-kv-grid' },
            el('div', { class: 'sp-kv' }, el('span', { class: 'sp-kk' }, 'Slots left'), el('span', { class: 'sp-kv-val' }, slots ?? '—')),
            el('div', { class: 'sp-kv' }, el('span', { class: 'sp-kk' }, 'Per slot'), el('span', { class: 'sp-kv-val' }, slots > 0 && me.purse != null ? money(Math.floor(me.purse / slots)) : '—')),
          ),
          after != null && slots > 1
            ? el('div', { class: 'sp-hint' + (after < (slots - 1) * settings.minPrice ? ' bad' : '') },
                `At ${money(bid)} you'd keep ${money(after)} for ${slots - 1} more (${money(Math.floor(after / (slots - 1)))} each).`)
            : null,
        );
        if (myBuys.length) {
          const counts = {};
          myBuys.forEach(b => { const r = roleShort(b.role); counts[r] = (counts[r] || 0) + 1; });
          add(el('div', { class: 'sp-hint' }, 'Seen you buy: ' +
            Object.entries(counts).map(([r, n]) => `${n} ${r}`).join(' · ')));
        }
      } else {
        add(el('div', { class: 'sp-hint' }, 'Can\'t tell which team is yours. Enter your manager name below.'));
      }

      // Rivals
      if (rivals.length) {
        const rows = rivals
          .map(t => ({ ...t, mb: maxBid(t) }))
          .sort((a, b) => (b.mb ?? -1) - (a.mb ?? -1));
        add(
          el('div', { class: 'sp-section-lbl' }, 'Rivals · who can still push the price'),
          el('table', { class: 'sp-table' },
            el('thead', null, el('tr', null, el('th', null, 'Team'), el('th', null, 'Purse'), el('th', null, 'Squad'), el('th', null, 'Max bid'))),
            el('tbody', null, rows.map(t => {
              const out = bid != null && t.mb != null && t.mb <= bid;
              const lead = t.leading || (leader && sameName(leader, t.name));
              return el('tr', { class: [out && 'out', lead && 'lead'].filter(Boolean).join(' ') || null },
                el('td', null, t.name, lead ? ' ●' : ''),
                el('td', null, money(t.purse)),
                el('td', null, t.count != null ? `${t.count}/${t.max || FALLBACK_SQUAD}` : '—'),
                el('td', null, money(t.mb)),
              );
            })),
          ),
          el('div', { class: 'sp-hint' }, `Max bid keeps ${money(settings.minPrice)} for each other open slot. Greyed out = can't beat the current bid.`),
        );
      }
      return frag;
    });
  }

  function renderWatch() {
    const resultFor = w => Object.values(log).find(e => sameName(e.name, w.name));
    const sig = JSON.stringify([watchlist, snapshot.player.name, watchlist.map(w => resultFor(w)?.status)]);
    draw('sp-watch-list', sig, () => {
      if (!watchlist.length) return el('div', { class: 'sp-hint' }, 'No players yet. Add names with a target price to get a heads-up when they come up.');
      return el('div', null, watchlist.map(w => {
        const live = snapshot.player.name && sameName(w.name, snapshot.player.name);
        const result = resultFor(w);
        return el('div', { class: 'sp-row' + (live ? ' live' : '') },
          el('span', { class: 'sp-row-name' }, w.name),
          el('span', { class: 'sp-row-meta' },
            w.target != null ? money(w.target) : 'no target',
            result ? ` · ${result.status === 'sold' ? `sold ${money(result.price)}` : 'unsold'}` : ''),
          el('button', { class: 'sp-x', title: 'Remove', onclick: () => removeWatch(w.key) }, '×'),
        );
      }));
    });
  }

  function renderLog() {
    const entries = Object.values(log).sort((a, b) => b.at - a.at);
    const sig = JSON.stringify(entries.map(e => [e.name, e.status, e.price, e.buyer]).concat(watchlist.map(w => w.key)));
    draw('sp-log-body', sig, () => {
      if (!entries.length) return el('div', { class: 'sp-hint' }, 'Nothing logged in this room yet. Players appear here as they go sold or unsold while this tab is open.');
      const unsold = entries.filter(e => e.status === 'unsold');
      const sold = entries.filter(e => e.status === 'sold');
      const star = e => (watchEntry(e.name) ? '★ ' : '');
      const frag = document.createDocumentFragment();
      if (unsold.length) {
        frag.append(
          el('div', { class: 'sp-section-lbl' }, `Unsold · ${unsold.length} (Round 2 targets)`),
          el('div', null, unsold.map(e => el('div', { class: 'sp-row' },
            el('span', { class: 'sp-row-name' }, star(e) + e.name),
            el('span', { class: 'sp-row-meta' }, [roleShort(e.role), e.base != null ? `base ${money(e.base)}` : ''].filter(Boolean).join(' · ')),
          ))),
        );
      }
      if (sold.length) {
        frag.append(
          el('div', { class: 'sp-section-lbl' }, `Sold · ${sold.length}`),
          el('div', null, sold.map(e => el('div', { class: 'sp-row' },
            el('span', { class: 'sp-row-name' }, star(e) + e.name),
            el('span', { class: 'sp-row-meta' }, `${money(e.price)} · ${e.buyer}`),
          ))),
        );
      }
      return frag;
    });
  }

  function renderAll(force) {
    if (force) for (const k in lastDrawn) delete lastDrawn[k];
    renderBanner();
    renderRoom();
    renderWatch();
    renderLog();
  }

  // ---------- wiring ----------

  function bind() {
    const nameInp = g('sp-set-name');
    const minInp = g('sp-set-min');
    if (nameInp) nameInp.value = settings.managerName;
    if (minInp) minInp.value = money(settings.minPrice).replace('₹', '');

    g('sp-set-save')?.addEventListener('click', () => {
      const min = Page.parseMoney('₹' + (minInp.value || '').replace('₹', ''));
      settings = {
        managerName: nameInp.value.trim(),
        minPrice: min && min > 0 ? min : DEFAULT_SETTINGS.minPrice,
      };
      minInp.value = money(settings.minPrice).replace('₹', '');
      save({ [KEYS.settings]: settings });
      renderAll(true);
    });

    const addName = g('sp-watch-name');
    const addTarget = g('sp-watch-target');
    const add = () => {
      const t = addTarget.value.trim();
      addWatch(addName.value, t ? Page.parseMoney('₹' + t.replace('₹', '')) : null);
      addName.value = '';
      addTarget.value = '';
    };
    g('sp-watch-add')?.addEventListener('click', add);
    addTarget?.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    g('sp-watch-current')?.addEventListener('click', () => {
      if (snapshot.player.name) { addName.value = snapshot.player.name; addTarget.focus(); }
    });

    g('sp-log-clear')?.addEventListener('click', () => {
      if (!confirm('Clear the sold/unsold log for this room?')) return;
      log = {};
      save({ [logKey]: log });
      renderAll(true);
    });
  }

  function init() {
    load(() => { bind(); renderAll(true); });
  }

  // Called by content.js on every poll with the player it detected.
  function tick(player) {
    if (logKey !== KEYS.logPrefix + Page.roomKey()) { endLot(); load(() => renderAll(true)); }
    snapshot = {
      player,
      base: Page.readBase(),
      bid: Page.readBid(),
      leader: Page.readLeader(),
      teams: Page.readTeams(settings.managerName),
    };
    trackLot(player, snapshot.base, snapshot.bid, snapshot.leader);
    renderAll(false);
  }

  return { init, tick };
})();
