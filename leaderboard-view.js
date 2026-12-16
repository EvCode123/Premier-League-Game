// Leaderboard page: shows leaderboard.json, which the GitHub Action rebuilds
// every 6 hours from everyone's picks (graded with scoring.js).

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

(async () => {
  await loadConfig();
  const board = document.getElementById("board");
  const lb = await loadJson("leaderboard.json", null);

  if (!onlineEnabled()) {
    board.innerHTML = `<div class="notice">The league isn't set up yet.</div>`;
    return;
  }
  if (!lb || !lb.players.length) {
    board.innerHTML = `<div class="notice">No scores yet. The table fills in after the first matchday is scored. In the meantime, <a href="index.html">get your picks in</a>.</div>`;
    return;
  }

  document.getElementById("updated").textContent = `Updated ${fmtDate(Date.parse(lb.updated))}`;
  const me = getAccount()?.name?.toLowerCase();
  const mds = lb.matchdays;
  const latest = mds[mds.length - 1];
  let rank = 0, prev = null;

  const rows = lb.players.map((p, i) => {
    if (p.total !== prev) { rank = i + 1; prev = p.total; }
    const cells = mds.map((md) => `<td class="num">${p.byMatchday[md] ?? "–"}</td>`).join("");
    return `<tr class="${p.name.toLowerCase() === me ? "me" : ""}">
      <td class="num rank">${rank}</td>
      <td>${esc(p.name)}</td>
      <td class="num total">${p.total}</td>
      ${cells}
    </tr>`;
  }).join("");

  board.innerHTML = `
    <p>${lb.players.length} players. Last scored: matchday ${latest} (out of ${lb.maxByMatchday[latest]}).</p>
    <div class="table-wrap"><table class="league">
      <thead><tr><th class="num">#</th><th>Player</th><th class="num">Total</th>${mds.map((md) => `<th class="num">MD${md}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
})();
