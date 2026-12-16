// Picks page: choose winner, score, half-time leader and a goalscorer for each match.

let DATA;

function squadOptions(team, selected) {
  const squad = DATA.teamsById[team.id]?.squad || [];
  const order = { Offence: 0, Midfield: 1, Defence: 2, Goalkeeper: 3 };
  return squad
    .slice()
    .sort((a, b) => (order[a.position] ?? 4) - (order[b.position] ?? 4) || a.name.localeCompare(b.name))
    .map((p) => `<option value="${p.id}" ${String(p.id) === String(selected) ? "selected" : ""}>${p.name}${p.position ? ` (${p.position})` : ""}</option>`)
    .join("");
}

function choiceButtons(name, m, value, locked) {
  const opts = [
    ["HOME_TEAM", m.homeTeam.shortName],
    ["DRAW", "Draw"],
    ["AWAY_TEAM", m.awayTeam.shortName],
  ];
  return `<div class="choices" data-field="${name}">` +
    opts.map(([v, label]) =>
      `<button type="button" data-value="${v}" class="${value === v ? "on" : ""}" ${locked ? "disabled" : ""}>${label}</button>`
    ).join("") + `</div>`;
}

function matchCard(m, pick) {
  const locked = isLocked(m);
  const p = pick || {};
  const hasSquads = DATA.teamsById[m.homeTeam.id]?.squad?.length;
  return `
  <article class="card ${locked ? "locked" : ""}" data-id="${m.id}">
    <header>
      ${teamBadge(m.homeTeam)}
      <span class="vs">${locked && m.score.fullTime.home != null ? `${m.score.fullTime.home} – ${m.score.fullTime.away}` : "vs"}</span>
      ${teamBadge(m.awayTeam)}
    </header>
    <p class="kickoff">${fmtDate(Date.parse(m.utcDate))}${locked ? " · 🔒 Picks locked" : " · picks lock at kick-off"}</p>

    <label>Who will win? <small>(${POINTS.winner} pts)</small></label>
    ${choiceButtons("winner", m, p.winner, locked)}

    <label>Final score <small>(${POINTS.score} pts)</small></label>
    <div class="score">
      <input type="number" min="0" max="20" data-field="home" value="${p.home ?? ""}" ${locked ? "disabled" : ""} aria-label="${m.homeTeam.shortName} goals">
      <span>–</span>
      <input type="number" min="0" max="20" data-field="away" value="${p.away ?? ""}" ${locked ? "disabled" : ""} aria-label="${m.awayTeam.shortName} goals">
    </div>

    <label>Who will be winning at half-time? <small>(${POINTS.halftime} pts)</small></label>
    ${choiceButtons("halftime", m, p.halftime, locked)}

    <label>Goalscorer (anytime) <small>(${POINTS.scorer} pts)</small></label>
    <select data-field="scorer" ${locked || !hasSquads ? "disabled" : ""}>
      <option value="">${hasSquads ? "— choose a player —" : "Squads load after the next data update"}</option>
      <option value="${NO_SCORER}" ${p.scorer === NO_SCORER ? "selected" : ""}>No goalscorer (0–0)</option>
      <optgroup label="${m.homeTeam.shortName}">${squadOptions(m.homeTeam, p.scorer)}</optgroup>
      <optgroup label="${m.awayTeam.shortName}">${squadOptions(m.awayTeam, p.scorer)}</optgroup>
    </select>

    <p class="status" aria-live="polite">${!pick ? "" : pick.unsynced ? "⚠ Saved on this device, not yet online" : "✓ Saved"}</p>
    <p class="warn"></p>
  </article>`;
}

function readCard(card) {
  const get = (f) => card.querySelector(`[data-field="${f}"]`);
  const on = (f) => get(f).querySelector("button.on")?.dataset.value || null;
  const num = (f) => (get(f).value === "" ? null : Math.max(0, parseInt(get(f).value, 10)));
  return { winner: on("winner"), home: num("home"), away: num("away"), halftime: on("halftime"), scorer: get("scorer").value || null };
}

function checkWarnings(card, pick) {
  const warns = [];
  const fromScore = resultOf(pick.home, pick.away);
  if (fromScore && pick.winner && fromScore !== pick.winner) warns.push("Your score doesn't match your winner.");
  if (pick.home === 0 && pick.away === 0 && pick.scorer && pick.scorer !== NO_SCORER) warns.push("You picked 0–0 but also a goalscorer.");
  if (pick.scorer === NO_SCORER && (pick.home > 0 || pick.away > 0)) warns.push("You picked 'No goalscorer' but your score has goals.");
  card.querySelector(".warn").textContent = warns.join(" ");
}

function wireCard(card) {
  const id = card.dataset.id;
  const status = card.querySelector(".status");
  let timer, queue = Promise.resolve();
  const save = () => {
    const pick = readCard(card);
    savePick(id, pick);
    checkWarnings(card, pick);
    renderSummary();
    if (!onlineEnabled() || !getAccount()) {
      status.textContent = "✓ Saved on this device";
      return;
    }
    status.textContent = "Saving…";
    clearTimeout(timer);
    // Wait for typing to stop, and send one save at a time so they arrive in order.
    timer = setTimeout(() => {
      const latest = readCard(card);
      queue = queue.then(() => pushPick(id, latest)).then(
        () => { status.textContent = "✓ Saved to the league"; },
        (err) => { status.textContent = `⚠ Not saved online: ${err.message}. It's kept on this device and will retry.`; }
      );
    }, 500);
  };

  card.querySelectorAll(".choices").forEach((group) => {
    group.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn || btn.disabled) return;
      group.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
      save();
    });
  });

  card.querySelectorAll("input").forEach((inp) =>
    inp.addEventListener("input", () => {
      // Typing a score fills in the winner for you.
      const p = readCard(card);
      const r = resultOf(p.home, p.away);
      if (r) card.querySelectorAll('[data-field="winner"] button').forEach((b) => b.classList.toggle("on", b.dataset.value === r));
      save();
    })
  );
  card.querySelector("select").addEventListener("change", save);

  const existing = loadPicks()[id];
  if (existing) checkWarnings(card, existing);
}

let currentMd;
function renderSummary() {
  const list = DATA.byMatchday[currentMd];
  const picks = loadPicks();
  const done = list.filter((m) => picks[m.id]).length;
  const rel = releaseTime(list);
  document.getElementById("summary").innerHTML =
    `<strong>${done}/${list.length}</strong> matches picked · max <strong>${list.length * 40}</strong> pts` +
    (rel ? ` · graded <strong>${fmtDate(rel, { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</strong>` : "");
}

function render(md) {
  currentMd = md;
  const picks = loadPicks();
  const root = document.getElementById("matches");
  root.innerHTML = DATA.byMatchday[md].map((m) => matchCard(m, picks[m.id])).join("");
  root.querySelectorAll(".card").forEach(wireCard);
  renderSummary();
}

// ---------- league account bar ----------
function renderAccount() {
  const box = document.getElementById("account");
  if (!onlineEnabled()) { box.hidden = true; return; }
  box.hidden = false;
  const acc = getAccount();
  if (acc) {
    box.innerHTML = `Playing as <strong></strong> · picks are saved to the league
      · <a href="leaderboard.html">Leaderboard</a> · <button type="button" id="logout">Log out</button>`;
    box.querySelector("strong").textContent = acc.name;
    box.querySelector("#logout").onclick = () => {
      if (!confirm("Log out on this device? Your picks stay saved in the league.")) return;
      leaveLeague();
      renderAccount();
      render(currentMd);
    };
    return;
  }
  box.innerHTML = `
    <form id="join">
      <strong>Join the league</strong>
      <input name="name" placeholder="Your name" maxlength="20" required autocomplete="nickname">
      <input name="pin" type="password" placeholder="PIN (4+ characters)" minlength="4" required autocomplete="current-password">
      <button type="submit">Join / log in</button>
      <span class="err" aria-live="polite"></span>
    </form>
    <small>New name = new player. Use the same name and PIN on any phone or computer. Your name shows on the leaderboard.</small>`;
  const form = box.querySelector("form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const err = form.querySelector(".err");
    err.textContent = "…";
    try {
      await joinLeague(form.name.value, form.pin.value);
      await syncPicks(DATA);
      renderAccount();
      render(currentMd);
    } catch (ex) {
      err.textContent = ex.message;
    }
  };
}

(async () => {
  await loadConfig();
  DATA = await loadData();
  if (!DATA.matches.length) {
    document.getElementById("matches").textContent = "Couldn't load matches.json.";
    return;
  }
  const md = currentMatchday(DATA);
  matchdaySelect(DATA, md, render);
  renderAccount();
  render(md);
  try {
    await syncPicks(DATA);
    render(currentMd);
  } catch (err) {
    document.getElementById("summary").insertAdjacentText("beforeend", ` · ⚠ Couldn't reach the league: ${err.message}`);
  }
})();
