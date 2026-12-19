// Runs in the GitHub Action after fetch-matches.js.
// 1. Sends kick-off times to Supabase (the database uses them to lock picks).
// 2. Downloads everyone's picks, grades every matchday whose grading time has
//    passed (same rules as the website, from scoring.js), and writes leaderboard.json.
// 3. For a gameweek in progress, also writes everyone's points so far ("live"),
//    which the leaderboard page shows separately from the final scores.
const fs = require("fs");
const S = require("./scoring.js");

// Only the top 10 get their full row in leaderboard.json, so the file (and the
// page) stays small even with thousands of players. Everyone else just gets
// their rank and total in "ranks", so the page can still show your own place.
const TOP = 10;

// Adds rank to an already-sorted list, with ties sharing a place (1, 2, 2, 4).
function addRanks(list) {
  let rank = 0, prev = null;
  return list.map((p, i) => {
    if (p.total !== prev) { rank = i + 1; prev = p.total; }
    return { ...p, rank };
  });
}

// { "lowercase name": [rank, total] } for everyone.
const rankMap = (list) => Object.fromEntries(list.map((p) => [p.name.toLowerCase(), [p.rank, p.total]]));

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const URL = (config.supabaseUrl || "").replace(/\/$/, "");
const KEY = process.env.SUPABASE_SERVICE_KEY;
const HEADERS = {
  apikey: KEY,
  // Older Supabase keys (eyJ...) also go in Authorization; newer sb_secret_ keys must not.
  ...(KEY && KEY.startsWith("eyJ") ? { Authorization: `Bearer ${KEY}` } : {}),
  "Content-Type": "application/json",
};

async function api(path, opts = {}) {
  const res = await fetch(`${URL}/rest/v1/${path}`, { ...opts, headers: { ...HEADERS, ...opts.headers } });
  if (!res.ok) throw new Error(`Supabase ${res.status} on ${path}: ${await res.text()}`);
  // Writes can come back with an empty body (even with status 200), so only parse
  // the response when there's something in it.
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// Supabase returns at most 1000 rows per request, so page through.
async function getAll(path) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await api(`${path}&limit=1000&offset=${offset}`);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function main() {
  if (!URL || !KEY) {
    console.log("Shared league not set up (config.json or SUPABASE_SERVICE_KEY missing) - skipping leaderboard.");
    return;
  }
  const matches = JSON.parse(fs.readFileSync("matches.json", "utf8")).matches;
  const history = JSON.parse(fs.readFileSync("scorer-history.json", "utf8"));

  await api("matches?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(matches.map((m) => ({ id: m.id, kickoff: m.utcDate }))),
  });

  const players = await getAll("players?select=id,name&order=id");
  const picks = await getAll("picks?select=*&order=player_id,match_id");

  // savedAt lets scoring.js ignore anything saved after kick-off (e.g. if a game was moved earlier).
  const picksByPlayer = {};
  for (const p of picks) (picksByPlayer[p.player_id] ||= {})[p.match_id] = { ...p, savedAt: p.updated_at };

  const data = { byMatchday: S.groupByMatchday(matches), history };
  const now = process.env.NOW ? Date.parse(process.env.NOW) : Date.now(); // NOW is for testing only
  const mds = Object.keys(data.byMatchday).map(Number).sort((a, b) => a - b)
    .filter((md) => S.gradeMatchday(data, md, {}, now).released);

  const maxByMatchday = {};
  const table = players.map((pl) => {
    const byMatchday = {};
    let total = 0;
    for (const md of mds) {
      const g = S.gradeMatchday(data, md, picksByPlayer[pl.id] || {}, now);
      maxByMatchday[md] = g.max;
      if (!g.picked) continue;
      byMatchday[md] = g.total;
      total += g.total;
    }
    return { name: pl.name, total, byMatchday };
  }).filter((p) => Object.keys(p.byMatchday).length)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const shownMds = mds.filter((md) => table.some((p) => md in p.byMatchday));

  // Gameweeks that have started but aren't scored yet: everyone's points so far
  // from the finished games, plus what they picked for those games (picks are
  // locked once a game kicks off, so it's fine to show them).
  const live = Object.keys(data.byMatchday).map(Number).sort((a, b) => a - b).map((md) => {
    const blank = S.gradeMatchday(data, md, {}, now);
    const finished = blank.games.filter((x) => x.grade.status === "graded").map((x) => x.match.id);
    if (blank.released || !finished.length) return null;
    const rows = players.map((pl) => {
      const g = S.gradeMatchday(data, md, picksByPlayer[pl.id] || {}, now);
      if (!g.picked) return null;
      const games = {};
      for (const x of g.games) {
        if (x.grade.status !== "graded") continue;
        const p = x.pick;
        games[x.match.id] = {
          points: x.grade.total,
          pick: p ? { winner: p.winner, home: p.home, away: p.away, halftime: p.halftime, scorer: p.scorer } : null,
        };
      }
      return { name: pl.name, total: g.total, games };
    }).filter(Boolean).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    const all = addRanks(rows);
    return {
      md, release: blank.release ? new Date(blank.release).toISOString() : null, finished,
      count: all.length, players: all.slice(0, TOP), ranks: rankMap(all),
    };
  }).filter((x) => x && x.players.length);
  const season = addRanks(table);
  fs.writeFileSync("leaderboard.json", JSON.stringify(
    {
      updated: new Date(now).toISOString(),
      matchdays: shownMds,
      maxByMatchday: Object.fromEntries(shownMds.map((md) => [md, maxByMatchday[md]])),
      count: season.length,
      players: season.slice(0, TOP),
      ranks: rankMap(season),
      live,
    }));
  console.log(`Leaderboard: ${table.length} players, ${shownMds.length} graded matchdays, ${live.length} in progress`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
