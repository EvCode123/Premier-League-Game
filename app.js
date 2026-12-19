// ===== Premier League Predictor =====
// Shared browser code for all pages. Scoring rules live in scoring.js.

const STORAGE_KEY = "pl-predictor-picks-v1";
// For testing: add ?now=2026-12-22T12:00:00Z to the URL to pretend it's a different time.
const NOW = (() => {
  const p = new URLSearchParams(location.search).get("now");
  return p ? Date.parse(p) : Date.now();
})();
// The time right now, ticking forward from NOW (so ?now= still works with countdowns).
const LOADED_AT = Date.now();
const nowMs = () => NOW + (Date.now() - LOADED_AT);

// ---------- data loading ----------
async function loadJson(url, fallback) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    return await res.json();
  } catch {
    return fallback;
  }
}

async function loadData() {
  const [matches, teams, history] = await Promise.all([
    loadJson("matches.json", { matches: [] }),
    loadJson("teams.json", { teams: [] }),
    loadJson("scorer-history.json", { snapshots: {} }),
  ]);
  const byMatchday = groupByMatchday(matches.matches);
  const teamsById = {};
  for (const t of teams.teams || []) teamsById[t.id] = t;
  // Games being played remember when we last got their data (checkedAt); older
  // files only have the time of the whole update (fetchedAt).
  for (const m of matches.matches) m.checkedAt ||= matches.fetchedAt;
  return { matches: matches.matches, byMatchday, teamsById, history };
}

// ---------- picks (saved in this browser) ----------
function loadPicks() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; }
}
function savePick(matchId, pick) {
  const all = loadPicks();
  all[matchId] = { ...pick, savedAt: new Date().toISOString(), ...(getAccount() ? { unsynced: true } : {}) };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

// ---------- helpers ----------
const isLocked = (m) => nowMs() >= Date.parse(m.utcDate) || !["SCHEDULED", "TIMED"].includes(m.status);

// "2d 4h", "4h 12m", "12m 30s"
// "Updated 12 min ago" for a game being played, from when we last got its data.
// Ticks along by itself (see the setInterval below).
const isLive = (m) => ["IN_PLAY", "PAUSED"].includes(m.status);
function updatedAgo(m, before = "") {
  if (!m.checkedAt) return "";
  return `${before}<span class="ago" data-at="${Date.parse(m.checkedAt)}">${agoText(Date.parse(m.checkedAt))}</span>`;
}
function agoText(at) {
  const mins = Math.floor((nowMs() - at) / 60000);
  if (mins < 1) return "Updated just now";
  if (mins < 60) return `Updated ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Updated ${hrs} hr${hrs > 1 ? "s" : ""} ago`;
  return `Updated ${fmtDate(at)}`;
}
setInterval(() => {
  document.querySelectorAll(".ago").forEach((el) => { el.textContent = agoText(+el.dataset.at); });
}, 30000);

function timeLeft(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function fmtDate(ms, opts) {
  return new Date(ms).toLocaleString(undefined, opts || {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

// The matchday people should be picking for: the first one with a game not yet kicked off.
function currentMatchday(data) {
  const mds = Object.keys(data.byMatchday).map(Number).sort((a, b) => a - b);
  return mds.find((md) => data.byMatchday[md].some((m) => !isLocked(m))) ?? mds[mds.length - 1];
}

// ---------- shared UI bits ----------
function teamBadge(t) {
  return `<span class="team"><img src="${t.crest}" alt="" loading="lazy"><span>${t.shortName}</span></span>`;
}

function playerName(data, m, id) {
  if (id === NO_SCORER) return "No goalscorer";
  for (const tid of [m.homeTeam.id, m.awayTeam.id]) {
    const p = data.teamsById[tid]?.squad?.find((x) => String(x.id) === String(id));
    if (p) return p.name;
  }
  return "Unknown player";
}

function matchdaySelect(data, selected, onChange) {
  const sel = document.getElementById("matchday");
  sel.innerHTML = Object.keys(data.byMatchday)
    .map(Number).sort((a, b) => a - b)
    .map((md) => `<option value="${md}" ${md === selected ? "selected" : ""}>Matchday ${md}</option>`)
    .join("");
  sel.onchange = () => onChange(+sel.value);
}

// ---------- shared league (Supabase) ----------
// Fill in config.json to turn this on. Without it the game still works, saving picks in this browser only.
const ACCOUNT_KEY = "pl-predictor-account-v1";
let CONFIG = {};

async function loadConfig() {
  CONFIG = await loadJson("config.json", {});
  return CONFIG;
}
const onlineEnabled = () => Boolean(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);

async function rpc(fn, args) {
  const res = await fetch(`${CONFIG.supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: CONFIG.supabaseAnonKey,
      // Older Supabase keys (eyJ...) also go in Authorization; newer sb_publishable_ keys must not.
      ...(CONFIG.supabaseAnonKey.startsWith("eyJ") ? { Authorization: `Bearer ${CONFIG.supabaseAnonKey}` } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || `Server error ${res.status}`);
  return body;
}

function getAccount() {
  try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY)); } catch { return null; }
}

async function joinLeague(name, pin) {
  const realName = await rpc("join_or_login", { p_name: name, p_pin: pin });
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ name: realName, pin }));
  // Picks made on this device before joining get uploaded on the next sync.
  const all = loadPicks();
  for (const id in all) all[id].unsynced = true;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  return realName;
}

function leaveLeague() {
  // Your picks are safe online; clear this device so a friend can log in here.
  localStorage.removeItem(ACCOUNT_KEY);
  localStorage.removeItem(STORAGE_KEY);
}

async function pushPick(matchId, pick) {
  const acc = getAccount();
  await rpc("save_pick", {
    p_name: acc.name, p_pin: acc.pin, p_match_id: +matchId,
    p_winner: pick.winner, p_home: pick.home, p_away: pick.away,
    p_halftime: pick.halftime, p_scorer: pick.scorer,
  });
  const all = loadPicks();
  if (all[matchId]) { delete all[matchId].unsynced; localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); }
}

// Upload anything saved offline (for matches not yet started), then download
// your picks from the server so they follow you between devices.
async function syncPicks(data) {
  if (!onlineEnabled() || !getAccount()) return;
  const byId = Object.fromEntries(data.matches.map((m) => [m.id, m]));
  for (const [id, p] of Object.entries(loadPicks())) {
    if (!p.unsynced) continue;
    if (byId[id] && !isLocked(byId[id])) {
      try { await pushPick(id, p); } catch { /* keep it flagged; try again next time */ }
    }
  }
  const acc = getAccount();
  const rows = await rpc("get_my_picks", { p_name: acc.name, p_pin: acc.pin });
  const all = loadPicks();
  for (const r of rows) {
    if (all[r.match_id]?.unsynced) continue;
    all[r.match_id] = {
      winner: r.winner, home: r.home, away: r.away, halftime: r.halftime, scorer: r.scorer, savedAt: r.updated_at,
    };
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}
