// Leaderboard page: shows leaderboard.json, which the GitHub Action rebuilds every
// time it updates the match data, from everyone's picks (graded with scoring.js).
// Final scores only count once a matchday is scored. A gameweek in progress gets
// its own "so far" table so you can see how everyone did in the finished games.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// leaderboard.json has ranks already; older files don't, so work them out then
// (ties share a place: 1, 2, 2, 4).
function ranked(players) {
  let rank = 0, prev = null;
  return players.map((p, i) => {
    if (p.rank != null) return p;
    if (p.total !== prev) { rank = i + 1; prev = p.total; }
    return { ...p, rank };
  });
}

// Only the top 10 are listed. If you're signed in and not in the top 10, your own
// place goes underneath, after a gap.
function yourRow(ranks, me, shown, emptyCells) {
  if (!me || !ranks || !ranks[me] || shown.some((p) => p.name.toLowerCase() === me)) return "";
  const [rank, total] = ranks[me];
  return `<tr class="gap"><td colspan="${3 + emptyCells}">…</td></tr>
    <tr class="me">
      <td class="num rank">${rank.toLocaleString()}</td>
      <td>You</td>
      <td class="num total">${total}</td>
      ${"<td></td>".repeat(emptyCells)}
    </tr>`;
}

function countLine(n, shown) {
  return n > shown ? `Top ${shown} of ${n.toLocaleString()} players.` : `${n} player${n === 1 ? "" : "s"}.`;
}

function pickText(data, m, pick) {
  if (!pick) return "no pick";
  const side = (r) => (r === "HOME_TEAM" ? m.homeTeam.tla : r === "AWAY_TEAM" ? m.awayTeam.tla : r === "DRAW" ? "Draw" : "—");
  const parts = [side(pick.winner)];
  if (pick.home != null) parts.push(`${pick.home}–${pick.away}`);
  return parts.join(" ");
}

function pickTitle(data, m, pick) {
  if (!pick) return "No pick for this game";
  const side = (r) => (r === "HOME_TEAM" ? m.homeTeam.shortName : r === "AWAY_TEAM" ? m.awayTeam.shortName : r === "DRAW" ? "Draw" : "—");
  return [
    `Result: ${side(pick.winner)}`,
    `Score: ${pick.home != null ? `${pick.home}–${pick.away}` : "—"}`,
    `Half-time: ${side(pick.halftime)}`,
    `Scorer: ${pick.scorer ? playerName(data, m, pick.scorer) : "—"}`,
  ].join("\n");
}

function liveSection(data, live, me) {
  const byId = Object.fromEntries(data.matches.map((m) => [m.id, m]));
  const games = live.finished.map((id) => byId[id]).filter(Boolean);
  const when = live.release
    ? fmtDate(Date.parse(live.release), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
    : "TBC";
  const head = games.map((m) => {
    const ft = m.score.fullTime;
    return `<th class="num game">${m.homeTeam.tla} ${ft.home}–${ft.away} ${m.awayTeam.tla}</th>`;
  }).join("");
  const rows = ranked(live.players).map((p) => {
    const cells = games.map((m) => {
      const g = p.games[m.id];
      if (!g) return `<td class="num">–</td>`;
      return `<td class="num game" title="${esc(pickTitle(data, m, g.pick))}">${g.points}<br><small class="muted">${esc(pickText(data, m, g.pick))}</small></td>`;
    }).join("");
    return `<tr class="${p.name.toLowerCase() === me ? "me" : ""}">
      <td class="num rank">${p.rank}</td>
      <td>${esc(p.name)}</td>
      <td class="num total">${p.total}</td>
      ${cells}
    </tr>`;
  }).join("") + yourRow(live.ranks, me, live.players, games.length);
  return `
    <h2>Matchday ${live.md} so far</h2>
    <p class="muted">${countLine(live.count ?? live.players.length, live.players.length)} Tap a score to see that player's full pick. Goalscorer points usually get added within an hour or so of each game ending.</p>
    <div class="table-wrap"><table class="league live">
      <thead><tr><th class="num">#</th><th>Player</th><th class="num">So far</th>${head}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

function seasonSection(lb, me) {
  if (!lb.players.length) {
    return `<h2>Season</h2><div class="notice">No final scores yet. The season table fills in after the first matchday is scored.</div>`;
  }
  const mds = lb.matchdays;
  const latest = mds[mds.length - 1];
  const rows = ranked(lb.players).map((p) => {
    const cells = mds.map((md) => `<td class="num">${p.byMatchday[md] ?? "–"}</td>`).join("");
    return `<tr class="${p.name.toLowerCase() === me ? "me" : ""}">
      <td class="num rank">${p.rank}</td>
      <td>${esc(p.name)}</td>
      <td class="num total">${p.total}</td>
      ${cells}
    </tr>`;
  }).join("") + yourRow(lb.ranks, me, lb.players, mds.length);
  return `
    <h2>Season</h2>
    <p>${countLine(lb.count ?? lb.players.length, lb.players.length)} Last scored: matchday ${latest} (out of ${lb.maxByMatchday[latest]}).</p>
    <div class="table-wrap"><table class="league">
      <thead><tr><th class="num">#</th><th>Player</th><th class="num">Total</th>${mds.map((md) => `<th class="num">MD${md}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

(async () => {
  await loadConfig();
  const board = document.getElementById("board");
  const lb = await loadJson("leaderboard.json", null);

  if (!onlineEnabled()) {
    board.innerHTML = `<div class="notice">The league isn't set up yet.</div>`;
    return;
  }
  const live = lb?.live || [];
  if (!lb || (!lb.players.length && !live.length)) {
    board.innerHTML = `<div class="notice">No scores yet. The table fills in as games finish. In the meantime, <a href="index.html">get your picks in</a>.</div>`;
    return;
  }

  document.getElementById("updated").textContent = `Updated ${fmtDate(Date.parse(lb.updated))}`;
  const me = getAccount()?.name?.toLowerCase();
  const data = live.length ? await loadData() : null;
  // Big banner at the top while a gameweek is in progress: these aren't final scores.
  const banner = live.map((l) => {
    const when = l.release
      ? fmtDate(Date.parse(l.release), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
      : "TBC";
    return `<div class="notice not-final"><strong>The final results for matchday ${l.md} are not in yet.</strong>
      Below is how everyone is doing so far, from the games that have finished. Final scores come in on
      <strong>${when}</strong>, and only then are they added to the season totals.</div>`;
  }).join("");
  board.innerHTML = banner + live.map((l) => liveSection(data, l, me)).join("") + seasonSection(lb, me);

  // Tapping a game cell swaps the short pick for the full one (and back).
  board.querySelectorAll("td.game").forEach((td) => {
    const small = td.querySelector("small");
    const short = small.textContent;
    td.addEventListener("click", () => {
      const open = small.textContent === short;
      small.textContent = open ? td.title : short;
      small.classList.toggle("full", open);
    });
  });
})();
