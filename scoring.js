// ===== Scoring rules =====
// Shared by the website (app.js, results.js) and the GitHub Action (leaderboard.js),
// so the leaderboard is graded exactly the same way as the results page.
(function (root) {
  const VOID = ["POSTPONED", "CANCELLED", "SUSPENDED"];
  const POINTS = { winner: 10, score: 10, scorer: 10, halftime: 10 }; // 40 max per match
  const CLOSE_SCORE = 5; // score one goal away from the real one (e.g. said 3-1, it ended 2-1)
  const NO_SCORER = "NONE";


  function resultOf(home, away) {
    if (home == null || away == null || home === "" || away === "") return null;
    return +home > +away ? "HOME_TEAM" : +home < +away ? "AWAY_TEAM" : "DRAW";
  }


  // When a matchday gets scored (10:00 UTC):
  // - Midweek round (last game on a Tuesday, Wednesday or Thursday) -> the Friday after.
  // - Any other round -> the first Monday or Tuesday after its last game ends:
  //   weekend round -> Monday; round ending with a Monday night game -> Tuesday.
  function releaseTime(list) {
    const played = list.filter((m) => !VOID.includes(m.status));
    if (!played.length) return null;
    const lastKickoff = Math.max(...played.map((m) => Date.parse(m.utcDate)));
    const lastEnd = lastKickoff + 2.5 * 3600e3;
    // Days are 0 = Sunday ... 6 = Saturday. Uses the kick-off day, so a late game
    // running past midnight still counts as the day it started.
    const midweek = [2, 3, 4].includes(new Date(lastKickoff).getUTCDay());
    const scoreDays = midweek ? [5] : [1, 2];
    const d = new Date(lastEnd);
    d.setUTCHours(10, 0, 0, 0);
    if (d.getTime() <= lastEnd) d.setUTCDate(d.getUTCDate() + 1);
    while (!scoreDays.includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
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
    if (pick.home != null && pick.away != null) {
      const goalsOff = Math.abs(+pick.home - ft.home) + Math.abs(+pick.away - ft.away);
      parts.score = goalsOff === 0 ? POINTS.score : goalsOff === 1 ? CLOSE_SCORE : 0;
    } else {
      parts.score = 0;
    }
    parts.halftime = pick.halftime && pick.halftime === actual.halftime ? POINTS.halftime : 0;

    // Every finished game is out of 40, even when the goalscorer can't be checked
    // (that part then shows as n/a / "later" and scores nothing).
    const max = POINTS.winner + POINTS.score + POINTS.halftime + POINTS.scorer;
    const totalGoals = ft.home + ft.away;
    if (pick.scorer === NO_SCORER) {
      parts.scorer = totalGoals === 0 ? POINTS.scorer : 0; // 0-0 is gradable without snapshots
    } else if (actual.scorers) {
      parts.scorer = pick.scorer && actual.scorers.some((s) => String(s.id) === String(pick.scorer)) ? POINTS.scorer : 0;
    } else {
      parts.scorer = null; // couldn't check yet (gameweek still on) or the data was missing
    }

    const total = Object.values(parts).reduce((a, b) => a + (b || 0), 0);
    return { status: "graded", total, max, parts, actual };
  }

  function gradeMatchday(data, md, picks, now = Date.now()) {
    const list = data.byMatchday[md];
    const release = releaseTime(list);
    const scorers = scorersForMatchday(data.history, md);
    // A pick only counts if it was saved before kick-off.
    const valid = (m) => {
      const p = picks[m.id];
      return p && !(p.savedAt && Date.parse(p.savedAt) >= Date.parse(m.utcDate)) ? p : undefined;
    };
    // Who scored: from the per-game snapshot if we have one (ready soon after the
    // game ends), otherwise from the matchday snapshots (ready after the round).
    const scorersFor = (m) => data.history?.games?.[m.id]?.scorers || scorers;
    const games = list.map((m) => ({ match: m, pick: valid(m), grade: gradeMatch(m, valid(m), scorersFor(m)) }));
    const allDone = games.every((g) => g.grade.status !== "pending");
    const released = release != null && now >= release && allDone;
    const total = games.reduce((a, g) => a + g.grade.total, 0);
    const max = games.reduce((a, g) => a + g.grade.max, 0);
    return { md, release, released, allDone, games, total, max, picked: games.some((g) => g.pick) };
  }

  // Group matches.json's list into { matchday: [matches sorted by kick-off] }.
  function groupByMatchday(matches) {
    const byMatchday = {};
    for (const m of matches) (byMatchday[m.matchday] ||= []).push(m);
    for (const list of Object.values(byMatchday)) list.sort((a, b) => a.utcDate.localeCompare(b.utcDate));
    return byMatchday;
  }

  const api = { VOID, POINTS, CLOSE_SCORE, NO_SCORER, resultOf, releaseTime, scorersForMatchday, gradeMatch, gradeMatchday, groupByMatchday };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(this);
