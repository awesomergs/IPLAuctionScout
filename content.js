// ============================================================
// IPL Auction Scout v3 — content.js
// Directly injects a panel into 11auction.com's right sidebar.
// No iframes = no CSP issues.
// ============================================================

const API = 'https://api.cricapi.com/v1';
let apiKey = '';
let lastPlayerName = '';
let lastPlayerRole = '';
let currentRequestId = 0; // used to cancel stale fetches
const DEBUG = false;
function log(...args) { if (DEBUG) console.log('[IPL Scout]', ...args); }

// ============================================================
// STEP 1 — Wait for the right-side panel, then inject scout
// ============================================================

function findInsertionPoint() {
  // The right panel seems to contain "TEAMS" heading and purse info.
  // We look for the container that holds "TEAMS" text.
  // Try multiple selectors to be resilient.
  const candidates = [
    // A div that contains a child with text "TEAMS"
    ...Array.from(document.querySelectorAll('div')).filter(el => {
      const txt = el.innerText?.trim();
      return txt && txt.startsWith('TEAMS') && el.children.length > 0 && el.offsetHeight > 0;
    }),
  ];
  // Pick the smallest matching container (most specific)
  candidates.sort((a, b) => a.offsetHeight - b.offsetHeight);
  return candidates[0] || null;
}

function findRightSidePanel() {
  // The outer right panel — look for the fixed/absolute right column
  // that contains both the purse and teams sections.
  const teamsEl = findInsertionPoint();
  if (!teamsEl) return null;
  // Walk up to find a scrollable/fixed parent that's the right column
  let el = teamsEl;
  for (let i = 0; i < 6; i++) {
    el = el.parentElement;
    if (!el) break;
    const style = window.getComputedStyle(el);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll' || style.position === 'fixed') &&
      el.offsetWidth < window.innerWidth * 0.6
    ) {
      return el;
    }
  }
  // Fallback: return parent of teamsEl
  return teamsEl?.parentElement || null;
}

function injectPanel() {
  if (document.getElementById('ipl-scout-panel')) return true;

  const container = findRightSidePanel();
  if (!container) return false;

  container.appendChild(buildPanelDOM());
  log('Panel injected into right sidebar');
  bootPanel();
  return true;
}

// ============================================================
// STEP 2 — Build the panel HTML as DOM nodes
// ============================================================

function buildPanelDOM() {
  const panel = document.createElement('div');
  panel.id = 'ipl-scout-panel';
  panel.innerHTML = `
    <!-- Header -->
    <div class="sp-header">
      <span class="sp-logo">🏏 Scout</span>
      <div class="sp-status">
        <div class="sp-dot" id="sp-dot"></div>
        <span id="sp-status-txt">Ready</span>
      </div>
    </div>

    <!-- Watchlist heads-up (filled by room.js) -->
    <div class="sp-banner" id="sp-banner" style="display:none"></div>

    <!-- Tabs -->
    <div class="sp-tabs" role="tablist">
      <button class="sp-tab active" data-pane="sp-pane-player" role="tab">Player</button>
      <button class="sp-tab" data-pane="sp-pane-room" role="tab">Room</button>
      <button class="sp-tab" data-pane="sp-pane-watch" role="tab">Watch</button>
      <button class="sp-tab" data-pane="sp-pane-log" role="tab">Log</button>
    </div>

    <div class="sp-pane" id="sp-pane-player">
    <!-- API Setup view -->
    <div class="sp-setup" id="sp-setup" style="display:none">
      <div class="sp-setup-h">One-time Setup</div>
      <div class="sp-setup-p">IPL Scout needs a free CricAPI key to fetch player stats.</div>
      <div class="sp-setup-step"><strong>1.</strong> Go to cricapi.com → Sign Up (free)</div>
      <div class="sp-setup-step"><strong>2.</strong> Copy your API Key from the dashboard</div>
      <div class="sp-setup-step"><strong>3.</strong> Paste it below and hit Save</div>
      <input class="sp-key-inp" id="sp-key-inp" type="text" placeholder="Paste CricAPI key…" autocomplete="off">
      <button class="sp-save-btn" id="sp-save-btn">Save & Start Scouting</button>
      <div class="sp-setup-p" style="font-size:9px">Free tier = 100 calls/day. ~2 calls per player. Plenty for a full auction.</div>
    </div>

    <!-- Main view -->
    <div id="sp-main">
      <!-- Search -->
      <div class="sp-search">
        <input class="sp-input" id="sp-input" type="text" placeholder="Player name…" autocomplete="off" spellcheck="false">
        <button class="sp-btn" id="sp-btn">Go</button>
      </div>

      <!-- Body -->
      <div class="sp-body" id="sp-body">
        <!-- Empty state -->
        <div class="sp-state" id="sp-empty">
          <div class="sp-state-icon">🏏</div>
          <div>Auto-populates when a player is up for bid</div>
        </div>

        <!-- Loading state -->
        <div class="sp-state" id="sp-loading" style="display:none">
          <div class="sp-spinner"></div>
          <div style="margin-top:4px">Fetching stats…</div>
        </div>

        <!-- Error state -->
        <div class="sp-state" id="sp-error" style="display:none">
          <div class="sp-state-icon">⚠️</div>
          <div id="sp-err-title" style="color:#F87171;font-weight:600">Not found</div>
          <div id="sp-err-sub">Try a different spelling.</div>
        </div>

        <!-- Player data -->
        <div id="sp-data" style="display:none">

          <div class="sp-player-hdr">
            <div class="sp-role-pill" id="sp-role-pill">Batsman</div>
            <div class="sp-pname" id="sp-pname">—</div>
            <div class="sp-pmeta" id="sp-pmeta">—</div>
          </div>

          <!-- Batting -->
          <div id="sp-bat-block">
            <div class="sp-section-lbl"> Career IPL · Batting</div>
            <div class="sp-stat-grid">
              <div class="sp-stat-box">
                <div class="sp-sv" id="sp-b-runs">—</div>
                <div class="sp-sl">Runs</div>
              </div>
              <div class="sp-stat-box">
                <div class="sp-sv neutral" id="sp-b-avg">—</div>
                <div class="sp-sl">Average</div>
              </div>
              <div class="sp-stat-box">
                <div class="sp-sv neutral" id="sp-b-sr">—</div>
                <div class="sp-sl">Strike Rate</div>
              </div>
            </div>
            <div class="sp-kv-grid">
              <div class="sp-kv"><span class="sp-kk">Matches</span><span class="sp-kv-val" id="sp-b-mat">—</span></div>
              <div class="sp-kv"><span class="sp-kk">Best</span><span class="sp-kv-val" id="sp-b-hs">—</span></div>
              <div class="sp-kv"><span class="sp-kk">50s / 100s</span><span class="sp-kv-val" id="sp-b-miles">—</span></div>
              <div class="sp-kv"><span class="sp-kk">4s / 6s</span><span class="sp-kv-val" id="sp-b-bounds">—</span></div>
            </div>
          </div>

          <!-- Bowling -->
          <div id="sp-bowl-block">
            <div class="sp-section-lbl">Career IPL · Bowling</div>
            <div class="sp-stat-grid">
              <div class="sp-stat-box">
                <div class="sp-sv" id="sp-w-wkts">—</div>
                <div class="sp-sl">Wickets</div>
              </div>
              <div class="sp-stat-box">
                <div class="sp-sv neutral" id="sp-w-econ">—</div>
                <div class="sp-sl">Economy</div>
              </div>
              <div class="sp-stat-box">
                <div class="sp-sv neutral" id="sp-w-avg">—</div>
                <div class="sp-sl">Average</div>
              </div>
            </div>
            <div class="sp-kv-grid">
              <div class="sp-kv"><span class="sp-kk">Matches</span><span class="sp-kv-val" id="sp-w-mat">—</span></div>
              <div class="sp-kv"><span class="sp-kk">Best</span><span class="sp-kv-val" id="sp-w-bbi">—</span></div>
              <div class="sp-kv"><span class="sp-kk">4W / 5W</span><span class="sp-kv-val" id="sp-w-hauls">—</span></div>
              <div class="sp-kv"><span class="sp-kk">Balls</span><span class="sp-kv-val" id="sp-w-ov">—</span></div>
            </div>
          </div>

          <!-- No IPL data -->
          <div class="sp-nodata" id="sp-nodata" style="display:none">
            No stats found :(
          </div>

          <div style="font-size:9px;color:#404050;text-align:right;margin-top:6px">
            CricAPI · <span id="sp-updated">—</span>
          </div>
        </div>
      </div>
    </div>
    </div>

    <!-- Room: purse planner + rivals -->
    <div class="sp-pane" id="sp-pane-room" style="display:none">
      <div class="sp-body" id="sp-room-body"></div>
      <div class="sp-settings">
        <div class="sp-section-lbl">Settings</div>
        <label class="sp-field"><span>Your manager name</span>
          <input class="sp-input" id="sp-set-name" type="text" placeholder="As shown in Teams" autocomplete="off" spellcheck="false"></label>
        <label class="sp-field"><span>Cheapest player price</span>
          <input class="sp-input" id="sp-set-min" type="text" placeholder="20 L" autocomplete="off" spellcheck="false"></label>
        <button class="sp-btn" id="sp-set-save">Save</button>
      </div>
    </div>

    <!-- Watchlist -->
    <div class="sp-pane" id="sp-pane-watch" style="display:none">
      <div class="sp-search sp-watch-add">
        <input class="sp-input" id="sp-watch-name" type="text" placeholder="Player name" autocomplete="off" spellcheck="false">
        <input class="sp-input sp-input-sm" id="sp-watch-target" type="text" placeholder="Max, e.g. 8 Cr" autocomplete="off" spellcheck="false">
        <button class="sp-btn" id="sp-watch-add">Add</button>
      </div>
      <div class="sp-body">
        <button class="sp-link-btn" id="sp-watch-current">+ Use player on the block</button>
        <div id="sp-watch-list"></div>
      </div>
    </div>

    <!-- Sold / unsold log -->
    <div class="sp-pane" id="sp-pane-log" style="display:none">
      <div class="sp-body" id="sp-log-body"></div>
      <div class="sp-body sp-log-foot"><button class="sp-link-btn" id="sp-log-clear">Clear this room's log</button></div>
    </div>

    <!-- Footer -->
    <div class="sp-footer">
      <span>IPL Scout v3.1</span>
      <span class="sp-key-link" id="sp-key-link">⚙ API Key</span>
    </div>
  `;
  return panel;
}

// ============================================================
// STEP 3 — Wire up interactions after injection
// ============================================================

function g(id) { return document.getElementById(id); }

function setStatus(label, type) {
  const dot = g('sp-dot');
  if (!dot) return;
  g('sp-status-txt').textContent = label;
  dot.className = 'sp-dot' + (type === 'loading' ? ' loading' : type === 'error' ? ' error' : '');
}

function showMain(state) {
  // state: 'empty' | 'loading' | 'error' | 'data'
  g('sp-empty').style.display   = state === 'empty'   ? 'flex' : 'none';
  g('sp-loading').style.display = state === 'loading' ? 'flex' : 'none';
  g('sp-error').style.display   = state === 'error'   ? 'flex' : 'none';
  g('sp-data').style.display    = state === 'data'    ? 'block': 'none';
}

function showSetup(show) {
  g('sp-setup').style.display = show ? 'flex' : 'none';
  g('sp-main').style.display  = show ? 'none' : 'block';
}

function showTab(paneId) {
  document.querySelectorAll('#ipl-scout-panel .sp-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.pane === paneId);
  });
  document.querySelectorAll('#ipl-scout-panel .sp-pane').forEach(p => {
    p.style.display = p.id === paneId ? 'block' : 'none';
  });
}

function showError(title, sub) {
  g('sp-err-title').textContent = title;
  g('sp-err-sub').textContent   = sub;
  showMain('error');
  setStatus('Error', 'error');
}

function bootPanel() {
  // Load key first
  chrome.storage.local.get(['cricapiKey'], result => {
    apiKey = result.cricapiKey || '';
    if (!apiKey) {
      showSetup(true);
    } else {
      showSetup(false);
      showMain('empty');
      setStatus('Ready', '');
    }
  });

  // Save key button
  g('sp-save-btn').addEventListener('click', () => {
    const k = g('sp-key-inp').value.trim();
    if (!k) return;
    chrome.storage.local.set({ cricapiKey: k }, () => {
      apiKey = k;
      showSetup(false);
      showMain('empty');
      setStatus('Ready', '');
    });
  });

  // API key link toggle
  g('sp-key-link').addEventListener('click', () => {
    showTab('sp-pane-player');
    const showing = g('sp-setup').style.display !== 'none';
    showSetup(!showing);
  });

  // Tabs
  document.querySelectorAll('#ipl-scout-panel .sp-tab').forEach(tab => {
    tab.addEventListener('click', () => showTab(tab.dataset.pane));
  });

  Room.init();

  // Search
  g('sp-btn').addEventListener('click', () => fetchPlayer(g('sp-input').value));
  g('sp-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') fetchPlayer(g('sp-input').value);
  });
}

// ============================================================
// STEP 4 — Player detection (polls the auction page DOM)
// ============================================================

function detectPlayer() {
  // Exact selector from inspected HTML:
  // <h3 class="text-[22px] font-bold text-text-primary ...">Name</h3>
  const nameEl = document.querySelector(
    'h3.font-bold[class*="truncate"], h3[class*="font-bold"][class*="text-text-primary"]'
  );

  // Role badge: <span class="... uppercase tracking-[1px] ...">Batsman</span>
  const roleEl = document.querySelector(
    'span[class*="uppercase"][class*="tracking"]'
  );

  return {
    name: nameEl?.innerText?.trim() || '',
    role: roleEl?.innerText?.trim() || '',
  };
}

function startPolling() {
  setInterval(() => {
    if (!g('ipl-scout-panel')) return;
    const { name, role } = detectPlayer();
    Room.tick({ name, role }); // planner, rivals, watchlist, log: no API calls
    if (!apiKey) return;
    if (name && (name !== lastPlayerName || role !== lastPlayerRole)) {
      lastPlayerName = name;
      lastPlayerRole = role;
      if (g('sp-input')) g('sp-input').value = name;
      log(`Detected: ${name} (${role})`);
      fetchPlayer(name, role);
    }
  }, 1500);
}

// ============================================================
// STEP 5 — API fetch + render
// ============================================================

async function fetchPlayer(name, hintRole) {
  name = (name || '').trim();
  if (!name || !apiKey) return;

  const reqId = ++currentRequestId;
  showMain('loading');
  setStatus('Fetching…', 'loading');
  if (g('sp-btn')) g('sp-btn').disabled = true;

  try {
    // Search
    const sRes = await fetch(`${API}/players?apikey=${apiKey}&search=${encodeURIComponent(name)}`);
    if (reqId !== currentRequestId) return; // superseded
    if (!sRes.ok) throw new Error(`HTTP ${sRes.status}`);
    const sData = await sRes.json();
    if (sData.status !== 'success') throw new Error(sData.reason || 'Search failed');

    const results = sData.data || [];
    if (!results.length) { showError('Player not found', `No results for "${name}".`); return; }

    // Pick best match
    const q = name.toLowerCase();
    const best =
      results.find(p => p.name.toLowerCase() === q) ||
      results.find(p => p.name.toLowerCase().startsWith(q)) ||
      results.find(p => p.name.toLowerCase().includes(q)) ||
      results[0];

    // Get full info
    const iRes = await fetch(`${API}/players_info?apikey=${apiKey}&id=${best.id}`);
    if (reqId !== currentRequestId) return;
    if (!iRes.ok) throw new Error(`HTTP ${iRes.status}`);
    const iData = await iRes.json();
    if (iData.status !== 'success') throw new Error(iData.reason || 'Info failed');

    if (g('sp-input')) g('sp-input').value = iData.data?.name || name;
    renderPlayer(iData.data, hintRole);
    setStatus('Live', '');

  } catch (err) {
    console.error('[IPL Scout]', err);
    if (err.message.includes('401') || err.message.includes('403')) {
      showError('Invalid API key', 'Click ⚙ API Key to update.');
    } else if (err.message.includes('429')) {
      showError('Daily limit hit', '100 calls/day on free tier.');
    } else {
      showError('Error', err.message.slice(0, 70));
    }
    setStatus('Error', 'error');
  } finally {
    if (g('sp-btn')) g('sp-btn').disabled = false;
  }
}

function safe(obj, key, fb = '—') {
  const v = obj?.[key];
  return (v == null || v === '' || v === '-') ? fb : String(v);
}

function renderPlayer(info, hintRole) {
  const role = resolveRole(info, hintRole);

  // Role pill
  const pillMap = {
    bat:  ['Batsman',      'rp-bat'],
    bowl: ['Bowler',       'rp-bowl'],
    all:  ['All-Rounder',  'rp-all'],
    wk:   ['Wicketkeeper', 'rp-wk'],
  };
  const pill = g('sp-role-pill');
  pill.textContent = pillMap[role][0];
  pill.className = `sp-role-pill ${pillMap[role][1]}`;

  g('sp-pname').textContent = info.name || '—';

  const country = safe(info, 'country');
  const batStyle = safe(info, 'battingStyle', '');
  const bowlStyle = safe(info, 'bowlingStyle', '');
  let styleStr = '';
  if (role === 'bowl') {
    styleStr = bowlStyle;
  } else if (role === 'all') {
    styleStr = [batStyle, bowlStyle].filter(Boolean).join(' & ');
  } else {
    // bat or wk
    styleStr = batStyle;
  }
  g('sp-pmeta').textContent = [country, styleStr].filter(x => x && x !== '—').join(' · ') || '—';
  
  const stats = Array.isArray(info.stats) ? info.stats : [];

  // CricAPI returns career aggregates only - labelled as IPL or T20
  // Each row is one stat cell: { fn, matchtype, stat, value }
  // Collect all IPL cells into a lookup object
  function collectStats(fn, matchtype) {
    const rows = stats.filter(s => s.fn === fn && (s.matchtype || '').toLowerCase() === matchtype);
    const obj = {};
    rows.forEach(s => { obj[(s.stat || '').trim().toLowerCase()] = (s.value || '').trim(); });
    return Object.keys(obj).length ? obj : null;
  }

  const iplBat  = collectStats('batting',  'ipl') || collectStats('batting',  't20');
  const iplBowl = collectStats('bowling', 'ipl') || collectStats('bowling', 't20');

  const showBat  = (role === 'bat' || role === 'wk' || role === 'all');
  const showBowl = (role === 'bowl' || role === 'all');

  // ---- Batting ----
  g('sp-bat-block').style.display = (showBat && iplBat) ? 'block' : 'none';
  if (showBat && iplBat) {
    g('sp-b-runs').textContent = safe(iplBat, 'runs');
    g('sp-b-avg').textContent  = safe(iplBat, 'avg');

    const sr = parseFloat(iplBat.sr || 0);
    const srEl = g('sp-b-sr');
    srEl.textContent = safe(iplBat, 'sr');
    srEl.className = 'sp-sv ' + (sr >= 150 ? 'good' : sr > 0 && sr < 100 ? 'bad' : 'neutral');

  g('sp-b-mat').textContent    = safe(iplBat, 'm');
  g('sp-b-hs').textContent     = safe(iplBat, 'hs');
  g('sp-b-miles').textContent  = `${safe(iplBat,'50s')} / ${safe(iplBat,'100s')}`;
  g('sp-b-bounds').textContent = `${safe(iplBat,'4s')} / ${safe(iplBat,'6s')}`;
  }

  // ---- Bowling ----
  g('sp-bowl-block').style.display = (showBowl && iplBowl) ? 'block' : 'none';
  if (showBowl && iplBowl) {
    g('sp-w-wkts').textContent = safe(iplBowl, 'wkts');

    const eco = parseFloat(iplBowl.econ || 0);
    const ecoEl = g('sp-w-econ');
    ecoEl.textContent = safe(iplBowl, 'econ');
    ecoEl.className = 'sp-sv ' + (eco > 0 && eco <= 7.5 ? 'good' : eco >= 10 ? 'bad' : 'neutral');

    g('sp-w-avg').textContent    = safe(iplBowl, 'avg');
    g('sp-w-mat').textContent    = safe(iplBowl, 'm');
    g('sp-w-bbi').textContent    = safe(iplBowl, 'bbi');
    g('sp-w-hauls').textContent  = `${safe(iplBowl,'4w')} / ${safe(iplBowl,'5w')}`;
    g('sp-w-ov').textContent     = safe(iplBowl, 'b'); 
  }

  // ---- No data fallback ----
  const hasData = (showBat && iplBat) || (showBowl && iplBowl);
  g('sp-nodata').style.display = hasData ? 'none' : 'block';

  g('sp-updated').textContent = new Date().toLocaleTimeString();
  showMain('data');
}

function resolveRole(info, hint) {
  const h = (hint || '').toLowerCase();
  const r = (info?.role || '').toLowerCase();
  const isKeeper = s => /wicket|keeper|\bwk\b/.test(s);
  if (isKeeper(h) || isKeeper(r)) return 'wk';
  if (h.includes('all')    || r.includes('all'))    return 'all';
  if (h.includes('bowl')   || r.includes('bowl'))   return 'bowl';
  return 'bat';
}

// ============================================================
// BOOT — retry injection until the right panel appears
// ============================================================
function tryInject() {
  const done = injectPanel();
  if (!done) {
    setTimeout(tryInject, 800);
  } else {
    startPolling();
  }
}

tryInject();
