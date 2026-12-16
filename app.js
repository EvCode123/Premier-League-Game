// ===== Premier League Predictor =====
// Shared code for index.html (make picks) and results.html (grades).

const STORAGE_KEY = "pl-predictor-picks-v1";
const VOID = ["POSTPONED", "CANCELLED", "SUSPENDED"];
const POINTS = { winner: 10, score: 10, scorer: 10, halftime: 10 }; // 40 max per match
const NO_SCORER = "NONE";

// For testing: add ?now=2026-12-22T12:00:00Z to the URL to pretend it's a different time.
const NOW = (() => {
  const p = new URLSearchParams(location.search).get("now");
  return p ? Date.parse(p) : Date.now();
})();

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
  const byMatchday = {};
  for (const m of matches.matches) (byMatchday[m.matchday] ||= []).push(m);
  for (const list of Object.values(byMatchday)) list.sort((a, b) => a.utcDate.localeCompare(b.utcDate));
  const teamsById = {};
  for (const t of teams.teams || []) teamsById[t.id] = t;
  return { matches: matches.matches, byMatchday, teamsById, history };
}

// ---------- picks (saved in this browser) ----------
function loadPicks() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; }
}
function savePick(matchId, pick) {
  const all = loadPicks();
  all[matchId] = { ...pick, savedAt: new Date().toISOString() };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

// ---------- helpers ----------
const isLocked = (m) => NOW >= Date.parse(m.utcDate) || !["SCHEDULED", "TIMED"].includes(m.status);

function resultOf(home, away) {
  if (home == null || away == null || home === "" || away === "") return null;
  return +home > +away ? "HOME_TEAM" : +home < +away ? "AWAY_TEAM" : "DRAW";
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

// Grades open at 10:00 UTC on the first Monday or Tuesday after the matchday's
// last game ends. Weekend round -> Monday; round ending with a Monday night game -> Tuesday.
function releaseTime(list) {
  const played = list.filter((m) => !VOID.includes(m.status));
  if (!played.length) return null;
  const lastEnd = Math.max(...played.map((m) => Date.parse(m.utcDate))) + 2.5 * 3600e3;
  const d = new Date(lastEnd);
  d.setUTCHours(10, 0, 0, 0);
  if (d.getTime() <= lastEnd) d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() !== 1 && d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.getTime();
}

// Who scored in a matchday? (playerId -> goals), worked out from two scorer snapshots.
// Returns null if we don't have the snapshots needed.
function scorersForMatchday(history, md) {
  const after = history.snapshots?.[md];
  const before = md === 1 ? { goals: {} } : history.snapshots?.[md - 1];
  if (!after || !before) return null;
  const out = {};
  for (const [id, p] of Object.entries(after.goals)) {
    const diff = p.goals - (before.goals[id]?.goals || 0);
    if (diff > 0) out[id] = { ...p, goals: diff };
  }
  return out;
}

// ---------- grading ----------
// status: "graded" | "void" (postponed) | "pending"
function gradeMatch(m, pick, scorers) {
  if (VOID.includes(m.status)) return { status: "void", total: 0, max: 0, parts: {} };
  if (m.status !== "FINISHED" && m.status !== "AWARDED") return { status: "pending", total: 0, max: 0, parts: {} };

  const ft = m.score.fullTime, ht = m.score.halfTime;
  const actual = {
    winner: m.score.winner,
    halftime: resultOf(ht.home, ht.away),
    scorers: scorers
      ? Object.entries(scorers)
          .filter(([, p]) => p.team === m.homeTeam.id || p.team === m.awayTeam.id)
          .map(([id, p]) => ({ id, ...p }))
      : null,
  };
  const parts = {};
  pick = pick || {};

  parts.winner = pick.winner && pick.winner === actual.winner ? POINTS.winner : 0;
  parts.score = pick.home != null && +pick.home === ft.home && +pick.away === ft.away ? POINTS.score : 0;
  parts.halftime = pick.halftime && pick.halftime === actual.halftime ? POINTS.halftime : 0;

  let max = POINTS.winner + POINTS.score + POINTS.halftime;
  const totalGoals = ft.home + ft.away;
  if (pick.scorer === NO_SCORER) {
    parts.scorer = totalGoals === 0 ? POINTS.scorer : 0; // 0-0 is gradable without snapshots
    max += POINTS.scorer;
  } else if (actual.scorers) {
    parts.scorer = pick.scorer && actual.scorers.some((s) => String(s.id) === String(pick.scorer)) ? POINTS.scorer : 0;
    max += POINTS.scorer;
  } else {
    parts.scorer = null; // couldn't check this week -> not counted against you
  }

  const total = Object.values(parts).reduce((a, b) => a + (b || 0), 0);
  return { status: "graded", total, max, parts, actual };
}

function gradeMatchday(data, md, picks) {
  const list = data.byMatchday[md];
  const release = releaseTime(list);
  const scorers = scorersForMatchday(data.history, md);
  const games = list.map((m) => ({ match: m, pick: picks[m.id], grade: gradeMatch(m, picks[m.id], scorers) }));
  const allDone = games.every((g) => g.grade.status !== "pending");
  const released = release != null && NOW >= release && allDone;
  const total = games.reduce((a, g) => a + g.grade.total, 0);
  const max = games.reduce((a, g) => a + g.grade.max, 0);
  return { md, release, released, allDone, games, total, max, picked: games.some((g) => g.pick) };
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
