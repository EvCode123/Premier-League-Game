// Leaderboard page: shows leaderboard.json, which the GitHub Action rebuilds
// every 6 hours from everyone's picks (graded with scoring.js).

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

(async () => {
  await loadConfig();
  const board = document.getElementById("board");
  const lb = await loadJson("leaderboard.json", null);

  if (!onlineEnabled()) {
    board.innerHTML = `<div class="notice">the league isn't switched on yet (see <b>LEAGUE-SETUP.md</b> in the repo).</div>`;
    return;
  }
  if (!lb || !lb.players.length) {
    board.innerHTML = `<div class="notice">nothing graded yet. <a href="index.html">join and make your picks</a> and the table shows up after the first week is marked.</div>`;
    return;
  }

  document.getElementById("updated").textContent = `last updated ${fmtDate(Date.parse(lb.updated))}`;
  const me = getAccount()?.name?.toLowerCase();
  const mds = lb.matchdays;
  const latest = mds[mds.length - 1];
  let rank = 0, prev = null;

  const rows = lb.players.map((p, i) => {
    if (p.total !== prev) { rank = i + 1; prev = p.total; }
    const cells = mds.map((md) => `<td class="num">${p.byMatchday[md] ?? "–"}</td>`).join("");
    return `<tr class="${p.name.toLowerCase() === me ? "me" : ""}">
      <td class="num rank">${rank === 1 ? `<span class="star" aria-label="first place"></span>` : ""}${rank}</td>
      <td>${esc(p.name)}</td>
      <td class="num total">${p.total}</td>
      ${cells}
    </tr>`;
  }).join("");

  board.innerHTML = `
    <p class="hand big-note">${lb.players.length} players · last marked: matchday ${latest} (out of ${lb.maxByMatchday[latest]})</p>
    <div class="table-wrap"><table class="league">
      <thead><tr><th class="num">#</th><th>name</th><th class="num">total</th>${mds.map((md) => `<th class="num">MD${md}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
})();
