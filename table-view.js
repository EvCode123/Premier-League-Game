// Table page: the Premier League standings, plus the results from the last
// two gameweeks so you can see how teams are doing.

const FINISHED = ["FINISHED", "AWARDED"];

// Work the table out from matches.json. Only used until the workflow has saved
// the official standings.json (which also includes things like point deductions).
function computeTable(matches) {
  const rows = {};
  const row = (t) => (rows[t.id] ||= {
    team: t, playedGames: 0, won: 0, draw: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0,
  });
  for (const m of matches) {
    const home = row(m.homeTeam), away = row(m.awayTeam);
    if (!FINISHED.includes(m.status)) continue;
    const h = m.score.fullTime.home, a = m.score.fullTime.away;
    for (const [r, f, ag] of [[home, h, a], [away, a, h]]) {
      r.playedGames++; r.goalsFor += f; r.goalsAgainst += ag;
      if (f > ag) { r.won++; r.points += 3; } else if (f === ag) { r.draw++; r.points += 1; } else r.lost++;
    }
  }
  return Object.values(rows)
    .map((r) => ({ ...r, goalDifference: r.goalsFor - r.goalsAgainst }))
    .sort((x, y) => y.points - x.points || y.goalDifference - x.goalDifference || y.goalsFor - x.goalsFor
      || x.team.shortName.localeCompare(y.team.shortName))
    .map((r, i) => ({ ...r, position: i + 1 }));
}

// Each team's last 5 results, oldest first, e.g. ["W", "D", "L", "W", "W"].
function formByTeam(matches) {
  const form = {};
  const done = matches.filter((m) => FINISHED.includes(m.status)).sort((a, b) => a.utcDate.localeCompare(b.utcDate));
  for (const m of done) {
    const h = m.score.fullTime.home, a = m.score.fullTime.away;
    (form[m.homeTeam.id] ||= []).push(h > a ? "W" : h === a ? "D" : "L");
    (form[m.awayTeam.id] ||= []).push(a > h ? "W" : h === a ? "D" : "L");
  }
  for (const id in form) form[id] = form[id].slice(-5);
  return form;
}

function standingsTable(table, form) {
  const sign = (n) => (n > 0 ? `+${n}` : n);
  const rows = table.map((r) => `
    <tr class="${r.position <= 4 ? "zone-top" : r.position >= 18 ? "zone-bottom" : ""}">
      <td class="num pos">${r.position}</td>
      <td>${teamBadge(r.team)}</td>
      <td class="num">${r.playedGames}</td>
      <td class="num">${r.won}</td>
      <td class="num">${r.draw}</td>
      <td class="num">${r.lost}</td>
      <td class="num wide">${r.goalsFor}</td>
      <td class="num wide">${r.goalsAgainst}</td>
      <td class="num">${sign(r.goalDifference)}</td>
      <td class="num total">${r.points}</td>
      <td class="form wide">${(form[r.team.id] || []).map((x) => `<span class="f-${x}">${x}</span>`).join("")}</td>
    </tr>`).join("");
  return `<div class="table-wrap"><table class="standings">
    <thead><tr>
      <th class="num">#</th><th>Team</th><th class="num" title="Played">P</th><th class="num" title="Won">W</th>
      <th class="num" title="Drawn">D</th><th class="num" title="Lost">L</th><th class="num wide" title="Goals for">GF</th>
      <th class="num wide" title="Goals against">GA</th><th class="num" title="Goal difference">GD</th>
      <th class="num" title="Points">Pts</th><th class="wide">Last 5</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function resultRow(m) {
  const ft = m.score.fullTime, ht = m.score.halfTime;
  let middle, note = "";
  if (FINISHED.includes(m.status)) {
    middle = `<b class="ft">${ft.home}–${ft.away}</b>`;
    note = `HT ${ht.home}–${ht.away}`;
  } else if (["IN_PLAY", "PAUSED"].includes(m.status)) {
    middle = `<b class="ft">${ft.home ?? 0}–${ft.away ?? 0}</b>`;
    note = `Playing now${updatedAgo(m, "<br>")}`;
  } else if (["POSTPONED", "CANCELLED", "SUSPENDED"].includes(m.status)) {
    middle = `<span class="tag">${m.status.toLowerCase()}</span>`;
  } else {
    middle = `<span class="muted">${fmtDate(Date.parse(m.utcDate), { hour: "2-digit", minute: "2-digit" })}</span>`;
    note = fmtDate(Date.parse(m.utcDate), { weekday: "short", day: "numeric", month: "short" });
  }
  return `<li>
    <span class="home">${teamBadge(m.homeTeam)}</span>
    <span class="mid">${middle}${note ? `<small>${note}</small>` : ""}</span>
    <span class="away">${teamBadge(m.awayTeam)}</span>
  </li>`;
}

function gameweekBlock(md, list) {
  return `<h2>Gameweek ${md}</h2><ul class="results">${list.map(resultRow).join("")}</ul>`;
}

(async () => {
  const [matchesData, standings] = await Promise.all([
    loadJson("matches.json", { matches: [] }),
    loadJson("standings.json", { table: [] }),
  ]);
  const matches = matchesData.matches;
  for (const m of matches) m.checkedAt ||= matchesData.fetchedAt; // for "Updated … ago"
  if (!matches.length) {
    document.getElementById("standings").textContent = "Couldn't load the match data.";
    return;
  }

  const official = standings.table && standings.table.length;
  const table = official ? standings.table : computeTable(matches);
  document.getElementById("standings").innerHTML = standingsTable(table, formByTeam(matches));
  if (official && standings.updated) {
    document.getElementById("updated").textContent = `Updated ${fmtDate(Date.parse(standings.updated))}`;
  }

  // The last gameweek with a finished game, and the one before it.
  const byMd = groupByMatchday(matches);
  const played = Object.keys(byMd).map(Number)
    .filter((md) => byMd[md].some((m) => FINISHED.includes(m.status)))
    .sort((a, b) => b - a);
  const latest = played[0];
  document.getElementById("recent").innerHTML = latest
    ? [latest, latest - 1].filter((md) => byMd[md]).map((md) => gameweekBlock(md, byMd[md])).join("")
    : `<p class="muted">No games played yet.</p>`;
})();
