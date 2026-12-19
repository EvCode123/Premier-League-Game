// Results page. Once a matchday's scoring time has passed it shows the final scores.
// Before that, it shows your points so far from the games that have finished.

let DATA;
let PROVISIONAL = false; // true while showing "so far" points for a gameweek in progress

function pts(v) {
  if (v == null && PROVISIONAL) return `<span class="pts na" title="We're still working out who scored. This usually takes up to an hour after the game, or until the gameweek is scored.">later</span>`;
  if (v == null) return `<span class="pts na" title="Scorer data wasn't available this week">n/a</span>`;
  return v ? `<span class="pts hit">+${v}</span>` : `<span class="pts miss">0</span>`;
}

function teamLabel(m, r) {
  return r === "HOME_TEAM" ? m.homeTeam.shortName : r === "AWAY_TEAM" ? m.awayTeam.shortName : r === "DRAW" ? "Draw" : "—";
}

function gameRow({ match: m, pick, grade }) {
  const p = pick || {};
  const ft = m.score.fullTime, ht = m.score.halfTime;
  if (grade.status === "void") {
    return `<tr><td>${teamBadge(m.homeTeam)} v ${teamBadge(m.awayTeam)}</td><td colspan="5" class="muted">${m.status.toLowerCase()}, doesn't count</td></tr>`;
  }
  if (grade.status === "pending") {
    const live = isLive(m);
    const mid = live ? `<b>${ft.home ?? 0}–${ft.away ?? 0}</b>` : `<span class="muted">v</span>`;
    const when = live ? `Playing now${updatedAgo(m, " · ")}` : `Kick-off ${fmtDate(Date.parse(m.utcDate))}`;
    return `<tr class="pending">
      <td>${teamBadge(m.homeTeam)} ${mid} ${teamBadge(m.awayTeam)}<br><small class="muted">${when}</small></td>
      <td>${teamLabel(m, p.winner)}</td>
      <td>${p.home != null ? `${p.home}–${p.away}` : "—"}</td>
      <td>${teamLabel(m, p.halftime)}</td>
      <td>${p.scorer ? playerName(DATA, m, p.scorer) : "—"}</td>
      <td class="muted">–</td>
    </tr>`;
  }
  const scorerNames = grade.actual.scorers
    ? grade.actual.scorers.map((s) => `${s.name}${s.goals > 1 ? ` (${s.goals})` : ""}`).join(", ") ||
      (ft.home + ft.away ? "own goals only" : "none")
    : ft.home + ft.away === 0 ? "none" : PROVISIONAL ? "still being checked" : "not available";
  return `<tr>
    <td>${teamBadge(m.homeTeam)} <b>${ft.home}–${ft.away}</b> ${teamBadge(m.awayTeam)}<br><small class="muted">HT ${ht.home}–${ht.away} · Goals: ${scorerNames}</small></td>
    <td>${teamLabel(m, p.winner)} ${pts(grade.parts.winner)}</td>
    <td>${p.home != null ? `${p.home}–${p.away}` : "—"} ${pts(grade.parts.score)}</td>
    <td>${teamLabel(m, p.halftime)} ${pts(grade.parts.halftime)}</td>
    <td>${p.scorer ? playerName(DATA, m, p.scorer) : "—"} ${pts(grade.parts.scorer)}</td>
    <td class="total">${grade.total}<small>/${grade.max}</small></td>
  </tr>`;
}

function render(md) {
  const picks = loadPicks();
  const g = gradeMatchday(DATA, md, picks, NOW);
  const root = document.getElementById("detail");
  PROVISIONAL = !g.released;
  const finishedGames = g.games.filter((x) => x.grade.status === "graded").length;
  if (finishedGames && !g.picked) {
    const signIn = onlineEnabled() && !getAccount()
      ? ` If you made picks on another phone or computer, join the league with the same name and PIN on the <a href="index.html">Make picks</a> page to see them here.`
      : "";
    root.innerHTML = `<div class="notice">There are no picks on this device for matchday ${md}.${signIn}
      You can see how those games went on the <a href="table.html">Table</a> page.</div>`;
    return;
  }
  const table = `<div class="table-wrap"><table>
      <thead><tr><th>Match</th><th>Result</th><th>Score</th><th>Half-time</th><th>Scorer</th><th>Pts</th></tr></thead>
      <tbody>${g.games.map(gameRow).join("")}</tbody>
    </table></div>`;

  if (!g.released) {
    const when = g.release ? fmtDate(g.release, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "TBC";
    const finished = g.games.filter((x) => x.grade.status === "graded").length;
    const waiting = g.release && NOW >= g.release && !g.allDone ? ", once the last results are in" : "";
    if (!finished) {
      root.innerHTML = `<div class="notice">Matchday ${md} gets scored on <strong>${when}</strong>${waiting}.
        Your points will start showing here as results come in.</div>`;
      return;
    }
    root.innerHTML = `
      <div class="graded">
        <span class="big-score provisional">${g.total}</span>
        <span>points so far for matchday ${md}, from ${finished} of ${g.games.length} games</span>
      </div>
      <div class="notice">These aren't final yet. Matchday ${md} gets scored on <strong>${when}</strong>${waiting}.
        That's when it goes on the season leaderboard. Scores update at half-time and full-time, and goalscorer points get added soon after each game ends.</div>
      ${table}`;
    return;
  }

  root.innerHTML = `
    <div class="graded">
      <span class="big-score">${g.total}</span>
      <span>out of ${g.max} for matchday ${md}${g.total === g.max && g.max ? ". A perfect week!" : ""}</span>
    </div>
    ${table}`;
}

function renderSeason() {
  const picks = loadPicks();
  const rows = Object.keys(DATA.byMatchday).map(Number).sort((a, b) => a - b)
    .map((md) => gradeMatchday(DATA, md, picks, NOW))
    .filter((g) => g.released && g.picked);
  const total = rows.reduce((a, g) => a + g.total, 0);
  const max = rows.reduce((a, g) => a + g.max, 0);
  document.getElementById("season").innerHTML = rows.length
    ? `Season so far: <strong>${total}</strong> points from ${rows.length} matchday${rows.length > 1 ? "s" : ""} · ` +
      rows.map((g) => `<a href="#" data-md="${g.md}">MD${g.md}: ${g.total}</a>`).join(" · ")
    : "Nothing's been scored yet.";
  document.querySelectorAll("#season a").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById("matchday").value = a.dataset.md;
      render(+a.dataset.md);
    })
  );
}

(async () => {
  await loadConfig();
  DATA = await loadData();
  try { await syncPicks(DATA); } catch { /* offline: show what's on this device */ }
  // Open on the latest matchday that has a finished game and is either still in
  // progress or one you picked for (so a gameweek in progress shows your points so
  // far), or else the one coming up.
  const picks = loadPicks();
  const mds = Object.keys(DATA.byMatchday).map(Number).sort((a, b) => a - b);
  const started = mds.filter((md) => {
    const g = gradeMatchday(DATA, md, picks, NOW);
    return (g.picked || !g.released) && g.games.some((x) => x.grade.status === "graded");
  });
  const md = started.length ? started[started.length - 1] : currentMatchday(DATA);
  matchdaySelect(DATA, md, render);
  renderSeason();
  render(md);
})();
