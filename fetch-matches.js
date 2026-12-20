const fs = require("fs"); 

const BASE = "https://api.football-data.org/v4/competitions/PL";
// no-cache asks for fresh data: football-data.org sometimes serves an old copy.
const HEADERS = { "X-Auth-Token": process.env.FOOTBALL_DATA_TOKEN, "Cache-Control": "no-cache" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Statuses that mean a match is "done" for this matchday (played, or not happening).
const DONE = ["FINISHED", "AWARDED", "POSTPONED", "CANCELLED"];
const NOT_STARTED = ["SCHEDULED", "TIMED", "POSTPONED", "CANCELLED"];

async function get(path) {
  const res = await fetch(BASE + path, { headers: HEADERS });   
  if (!res.ok) throw new Error(`API error ${res.status} on ${path}`);  
  return res.json();
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

// football-data.org sometimes glitches and sends a game that has already been
// played (or is being played) back as "not started" with no score. If we saved
// that, the results and leaderboard would lose the game. So if the new data says
// a game went backwards (same kick-off time, already kicked off), keep the copy
// we already had. A real postponement comes through as POSTPONED or a new
// kick-off time, so it isn't affected.
function keepFinishedResults(data, quiet = false) {
  const now = new Date().toISOString();
  let old;
  try { old = JSON.parse(fs.readFileSync("matches.json", "utf8")); } catch { old = { matches: [] }; }
  const before = new Map((old.matches || []).map((m) => [m.id, m]));
  const rank = (s) => (["FINISHED", "AWARDED"].includes(s) ? 2 : ["IN_PLAY", "PAUSED"].includes(s) ? 1 : 0);
  let kept = 0;
  data.matches = data.matches.map((m) => {
    const prev = before.get(m.id);
    // Older copy = its status went backwards, or the API's own "last changed"
    // time for the game is earlier than the one we already have.
    const older = prev && prev.lastUpdated && m.lastUpdated && Date.parse(m.lastUpdated) < Date.parse(prev.lastUpdated);
    const wentBack = prev && prev.utcDate === m.utcDate && Date.parse(m.utcDate) < Date.now() &&
      ((["SCHEDULED", "TIMED", "IN_PLAY", "PAUSED"].includes(m.status) && rank(m.status) < rank(prev.status)) || older);
    if (!wentBack) return ["IN_PLAY", "PAUSED"].includes(m.status) ? { ...m, checkedAt: now } : m;
    kept++;
    if (!quiet) console.warn(`API sent ${m.homeTeam.shortName} v ${m.awayTeam.shortName} as ${m.status}; keeping our ${prev.status} copy.`);
    return { ...prev, checkedAt: prev.checkedAt || old.fetchedAt }; // as of when we last got it right
  });
  if (kept && !quiet) console.warn(`Kept ${kept} game(s) from the last update because the API data went backwards.`);
  return kept;
}

// ---------- Who scored in each game (per-game snapshots) ----------
// The same idea as the matchday snapshots, but for one game at a time:
//   "before": the two teams' players' goal totals, saved before kick-off
//             (refreshed on every update in the 48 hours before the game)
//   "after":  the totals once the game has finished
// Any player from those two teams whose total went up scored in that game.
// The result goes in history.games[matchId] and the website grades with it
// straight away. If a game has no "before" of its own, the previous matchday's
// snapshot is used instead (if neither team has played since); failing that,
// the website falls back to the matchday snapshots.
const HOUR = 3600e3;
const BEFORE_WINDOW = 48 * HOUR;  // start saving "before" 48 hours ahead
const TABLE_CATCH_UP = 3 * HOUR;  // give the scorers table 3 hours to count a team's last game
const SCORER_DEADLINE = 5 * HOUR; // stop waiting for the table 5 hours after kick-off

function teamGoals(goals, teamIds) {
  const out = {};
  for (const [id, p] of Object.entries(goals)) if (teamIds.includes(p.team)) out[id] = p;
  return out;
}

// Backup "before" for a game that missed its own: the snapshot saved at the end
// of the previous matchday, as long as neither team has played any other game
// since that snapshot was taken (otherwise those goals would get mixed in).
function beforeFromSnapshot(m, matches, history, now) {
  const snap = history.snapshots?.[m.matchday - 1];
  if (!snap) return null;
  const taken = Date.parse(snap.takenAt), ko = Date.parse(m.utcDate);
  if (taken >= ko) return null;
  const teamIds = [m.homeTeam.id, m.awayTeam.id];
  const otherGame = matches.some((x) => x.id !== m.id &&
    (teamIds.includes(x.homeTeam.id) || teamIds.includes(x.awayTeam.id)) &&
    Date.parse(x.utcDate) > taken && Date.parse(x.utcDate) <= now &&
    !["SCHEDULED", "TIMED", "POSTPONED", "CANCELLED"].includes(x.status));
  return otherGame ? null : { takenAt: snap.takenAt, goals: teamGoals(snap.goals, teamIds) };
}

function perGameScorers(matches, goals, history) {
  history.before ||= {};
  history.games ||= {};
  const now = Date.now();
  const kickoff = (m) => Date.parse(m.utcDate);
  const teams = (m) => [m.homeTeam.id, m.awayTeam.id];

  for (const m of matches) {
    const id = String(m.id);
    if (history.games[id]) continue;
    const ko = kickoff(m);

    // Before kick-off: save (or refresh) the two teams' goal totals, as long as
    // each team's previous game finished long enough ago to be in the table.
    if (now < ko && ko - now <= BEFORE_WINDOW && ["SCHEDULED", "TIMED"].includes(m.status)) {
      const settled = teams(m).every((t) => {
        const prev = matches
          .filter((x) => teams(x).includes(t) && kickoff(x) < ko)
          .sort((a, b) => kickoff(b) - kickoff(a))[0];
        return !prev || (DONE.includes(prev.status) && now - kickoff(prev) >= TABLE_CATCH_UP);
      });
      if (settled) history.before[id] = { takenAt: new Date(now).toISOString(), goals: teamGoals(goals, teams(m)) };
      continue;
    }

    // After the game: work out who scored. Wait until the goals found add up to
    // the score (the table can lag a little), or give up waiting after a few
    // hours (own goals don't count for anyone, so those games never add up).
    if (!["FINISHED", "AWARDED"].includes(m.status)) continue;
    const before = history.before[id] || beforeFromSnapshot(m, matches, history, now);
    if (!before) continue;
    const scorers = {};
    let found = 0;
    for (const [pid, p] of Object.entries(teamGoals(goals, teams(m)))) {
      const diff = p.goals - (before.goals[pid]?.goals || 0);
      if (diff > 0) { scorers[pid] = { ...p, goals: diff }; found += diff; }
    }
    const total = (m.score.fullTime.home || 0) + (m.score.fullTime.away || 0);
    if (found >= total || now - ko >= SCORER_DEADLINE) {
      history.games[id] = { takenAt: new Date(now).toISOString(), complete: found >= total, scorers };
      delete history.before[id];
      console.log(`Goalscorers for ${m.homeTeam.shortName} v ${m.awayTeam.shortName}: ${Object.values(scorers).map((p) => p.name).join(", ") || "none found"}`);
    }
  }

  // Tidy up "before" entries for games that moved or were called off.
  for (const id of Object.keys(history.before)) {
    const m = matches.find((x) => String(x.id) === id);
    if (!m || now - kickoff(m) > 7 * 24 * HOUR) delete history.before[id];
  }
}

async function main() {
  // 1. Fixtures + results (same as before)
  // If the API hands us an old copy (games going backwards), wait and ask again,
  // up to 3 tries. If it's still old, keep our copy of those games (see above),
  // and don't trust this run's scorers table either.
  let data, stale = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    data = await get("/matches");
    stale = keepFinishedResults(JSON.parse(JSON.stringify(data)), true);
    if (!stale) break;
    console.warn(`Try ${attempt}: the API sent an old copy of the matches (${stale} game(s) went backwards).`);
    if (attempt < 3) await sleep(20000);
  }
  keepFinishedResults(data);
  data.fetchedAt = new Date().toISOString(); // should-update.js uses this to know when we last checked
  fs.writeFileSync("matches.json", JSON.stringify(data, null, 2));

  // 2. The official Premier League table (free tier), for the Table page.
  try {
    const st = await get("/standings");
    const total = (st.standings || []).find((s) => s.type === "TOTAL") || { table: [] };
    const table = total.table.map((r) => ({
      position: r.position,
      team: { id: r.team.id, shortName: r.team.shortName, tla: r.team.tla, crest: r.team.crest },
      playedGames: r.playedGames,
      won: r.won,
      draw: r.draw,
      lost: r.lost,
      goalsFor: r.goalsFor,
      goalsAgainst: r.goalsAgainst,
      goalDifference: r.goalDifference,
      points: r.points,
    }));
    // Same old-copy problem: the table can't go back to fewer games played.
    const played = (t) => t.reduce((a, r) => a + (r.playedGames || 0), 0);
    const oldTable = readJson("standings.json", { table: [] }).table;
    if (table.length && played(table) >= played(oldTable)) {
      fs.writeFileSync("standings.json", JSON.stringify({ updated: new Date().toISOString(), table }, null, 2));
    } else {
      console.warn("The API sent an old copy of the table - keeping ours.");
    }
  } catch (err) {
    console.warn("Could not update standings.json:", err.message);
  }

  // 3. Squads, so people can pick a goalscorer (free tier)
  try {
    const teams = await get("/teams");
    const slim = teams.teams.map((t) => ({
      id: t.id,
      name: t.name,
      shortName: t.shortName,
      tla: t.tla,
      crest: t.crest,
      squad: (t.squad || []).map((p) => ({ id: p.id, name: p.name, position: p.position })),
    }));
    fs.writeFileSync("teams.json", JSON.stringify({ updated: new Date().toISOString(), teams: slim }, null, 2));
  } catch (err) {
    console.warn("Could not update teams.json:", err.message);
  }

  // 4. Top scorers snapshot. Goal-by-goal data is a paid feature, but the
  //    scorers table is free. We save a snapshot once each matchday is
  //    finished; the difference between two snapshots tells us who scored.
  const scorers = await get("/scorers?limit=500");
  const goals = {};
  for (const s of scorers.scorers || []) {
    goals[s.player.id] = { goals: s.goals || 0, team: s.team.id, name: s.player.name };
  }

  const history = readJson("scorer-history.json", { snapshots: {} });

  // Goal totals only ever go up. If this copy of the scorers table has fewer goals
  // than the last one we saw, or the match data was an old copy, it can't be
  // trusted, so skip the goalscorer step this time.
  const goalCount = Object.values(goals).reduce((a, p) => a + p.goals, 0);
  if (stale || goalCount < (history.lastGoalCount || 0)) {
    console.warn("The API data looks out of date - skipping goalscorer snapshots this time.");
    return;
  }
  history.lastGoalCount = goalCount;
  const byMatchday = {};
  for (const m of data.matches) (byMatchday[m.matchday] ||= []).push(m);

  for (const [md, list] of Object.entries(byMatchday)) {
    if (history.snapshots[md]) continue;
    if (!list.every((m) => DONE.includes(m.status))) continue;

    // Only a clean snapshot if nothing from a later round has kicked off yet.
    const lastKick = Math.max(...list.map((m) => Date.parse(m.utcDate)));
    const laterStarted = data.matches.some(
      (m) => m.matchday != md && Date.parse(m.utcDate) > lastKick && !NOT_STARTED.includes(m.status)
    );
    if (laterStarted) continue;

    history.snapshots[md] = { takenAt: new Date().toISOString(), goals };
    console.log(`Saved scorer snapshot for matchday ${md}`);
  }

  perGameScorers(data.matches, goals, history);
  fs.writeFileSync("scorer-history.json", JSON.stringify(history, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
