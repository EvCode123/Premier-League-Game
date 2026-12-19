const fs = require("fs"); 

const BASE = "https://api.football-data.org/v4/competitions/PL";
const HEADERS = { "X-Auth-Token": process.env.FOOTBALL_DATA_TOKEN }; 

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
function keepFinishedResults(data) {
  const now = new Date().toISOString();
  let old;
  try { old = JSON.parse(fs.readFileSync("matches.json", "utf8")); } catch { old = { matches: [] }; }
  const before = new Map((old.matches || []).map((m) => [m.id, m]));
  const rank = (s) => (["FINISHED", "AWARDED"].includes(s) ? 2 : ["IN_PLAY", "PAUSED"].includes(s) ? 1 : 0);
  let kept = 0;
  data.matches = data.matches.map((m) => {
    const prev = before.get(m.id);
    const wentBack = prev && prev.utcDate === m.utcDate && Date.parse(m.utcDate) < Date.now() &&
      ["SCHEDULED", "TIMED", "IN_PLAY", "PAUSED"].includes(m.status) && rank(m.status) < rank(prev.status);
    if (!wentBack) return ["IN_PLAY", "PAUSED"].includes(m.status) ? { ...m, checkedAt: now } : m;
    kept++;
    console.warn(`API sent ${m.homeTeam.shortName} v ${m.awayTeam.shortName} as ${m.status}; keeping our ${prev.status} copy.`);
    return { ...prev, checkedAt: prev.checkedAt || old.fetchedAt }; // as of when we last got it right
  });
  if (kept) console.warn(`Kept ${kept} game(s) from the last update because the API data went backwards.`);
}

async function main() {
  // 1. Fixtures + results (same as before)
  const data = await get("/matches");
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
    fs.writeFileSync("standings.json", JSON.stringify({ updated: new Date().toISOString(), table }, null, 2));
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
  fs.writeFileSync("scorer-history.json", JSON.stringify(history, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
