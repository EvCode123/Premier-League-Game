// Results page: grades each matchday once its grading time (Mon/Tue 10:00 UTC) has passed.

let DATA;
const LABEL = { HOME_TEAM: "Home", AWAY_TEAM: "Away", DRAW: "Draw" };

function pts(v) {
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
  const scorerNames = grade.actual.scorers
    ? grade.actual.scorers.map((s) => `${s.name}${s.goals > 1 ? ` (${s.goals})` : ""}`).join(", ") ||
      (ft.home + ft.away ? "own goals only" : "none")
    : ft.home + ft.away === 0 ? "none" : "not available";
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

  if (!g.released) {
    const when = g.release ? fmtDate(g.release, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "TBC";
    root.innerHTML = `<div class="notice">Matchday ${md} gets scored on <strong>${when}</strong>${
      g.release && NOW >= g.release && !g.allDone ? ", once the last results are in" : ""
    }. Check back then.</div>`;
    return;
  }

  root.innerHTML = `
    <div class="graded">
      <span class="big-score">${g.total}</span>
      <span>out of ${g.max} for matchday ${md}${g.total === g.max && g.max ? ". A perfect week!" : ""}</span>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Match</th><th>Result</th><th>Score</th><th>Half-time</th><th>Scorer</th><th>Pts</th></tr></thead>
      <tbody>${g.games.map(gameRow).join("")}</tbody>
    </table></div>`;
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
  // Default to the most recent matchday that has been graded (or would be next).
  const mds = Object.keys(DATA.byMatchday).map(Number).sort((a, b) => a - b);
  const graded = mds.filter((md) => gradeMatchday(DATA, md, {}, NOW).released);
  const md = graded.length ? graded[graded.length - 1] : currentMatchday(DATA);
  matchdaySelect(DATA, md, render);
  renderSeason();
  render(md);
})();
