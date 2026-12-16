// Results page: grades each matchday once its grading time (Mon/Tue 10:00 UTC) has passed.

let DATA;
const LABEL = { HOME_TEAM: "Home", AWAY_TEAM: "Away", DRAW: "Draw" };

function pts(v) {
  if (v == null) return `<span class="pts na" title="couldn't check scorers this week">n/a</span>`;
  return v ? `<span class="pts hit" aria-label="right, plus ${v}">✓ +${v}</span>` : `<span class="pts miss" aria-label="wrong">✗</span>`;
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
    <td>${teamBadge(m.homeTeam)} <b>${ft.home}–${ft.away}</b> ${teamBadge(m.awayTeam)}<br><small class="muted">HT ${ht.home}–${ht.away} · scored: ${scorerNames}</small></td>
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
    root.innerHTML = `<div class="notice pending"><span class="hand">not graded yet</span>
      Matchday ${md} gets marked on <strong>${when}</strong>${
      g.release && NOW >= g.release && !g.allDone ? ", once the last results are in." : "."
    }</div>`;
    return;
  }

  root.innerHTML = `
    <div class="graded">
      <span class="grade-circle"><b>${g.total}</b><small>/${g.max}</small></span>
      <span class="graded-label">Matchday ${md}${g.total === g.max && g.max ? `<span class="sticker">perfect week!</span>` : ""}</span>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>match</th><th>winner</th><th>score</th><th>half-time</th><th>scorer</th><th>pts</th></tr></thead>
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
    ? `season so far: <strong>${total}</strong> / ${max} over ${rows.length} week${rows.length > 1 ? "s" : ""} · ` +
      rows.map((g) => `<a href="#" data-md="${g.md}">MD${g.md}: ${g.total}</a>`).join(" · ")
    : "nothing graded yet. go make some picks.";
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
