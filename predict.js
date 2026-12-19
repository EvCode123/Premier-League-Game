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
      <span class="vs">${locked && m.score.fullTime.home != null ? `${m.score.fullTime.home}–${m.score.fullTime.away}` : "v"}</span>
      ${teamBadge(m.awayTeam)}
    </header>
    ${isLive(m) ? `<p class="live-note">Playing now${updatedAgo(m, " · ")}</p>` : ""}
    <p class="kickoff">${fmtDate(Date.parse(m.utcDate))}${locked
      ? ` <span class="tag">Locked</span>`
      : ` · <span class="countdown" data-kickoff="${Date.parse(m.utcDate)}"></span>`}</p>

    <label>Result <span class="worth">${POINTS.winner}</span></label>
    ${choiceButtons("winner", m, p.winner, locked)}

    <label>Score <span class="worth">${POINTS.score}</span></label>
    <div class="score">
      <input type="number" min="0" max="20" data-field="home" value="${p.home ?? ""}" ${locked ? "disabled" : ""} aria-label="${m.homeTeam.shortName} goals">
      <span>–</span>
      <input type="number" min="0" max="20" data-field="away" value="${p.away ?? ""}" ${locked ? "disabled" : ""} aria-label="${m.awayTeam.shortName} goals">
    </div>

    <label>Winning at half-time <span class="worth">${POINTS.halftime}</span></label>
    ${choiceButtons("halftime", m, p.halftime, locked)}

    <label>Goalscorer <span class="worth">${POINTS.scorer}</span></label>
    <select data-field="scorer" ${locked || !hasSquads ? "disabled" : ""}>
      <option value="">${hasSquads ? "Pick a player" : "Squads aren't loaded yet"}</option>
      <option value="${NO_SCORER}" ${p.scorer === NO_SCORER ? "selected" : ""}>No goalscorer (0–0)</option>
      <optgroup label="${m.homeTeam.shortName}">${squadOptions(m.homeTeam, p.scorer)}</optgroup>
      <optgroup label="${m.awayTeam.shortName}">${squadOptions(m.awayTeam, p.scorer)}</optgroup>
    </select>

    <p class="status" aria-live="polite">${!pick ? "" : pick.unsynced ? "Saved on this device only" : "Saved"}</p>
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
  if (fromScore && pick.winner && fromScore !== pick.winner) warns.push("Your score and result don't match.");
  if (pick.home === 0 && pick.away === 0 && pick.scorer && pick.scorer !== NO_SCORER) warns.push("You've gone 0–0 but picked a goalscorer.");
  if (pick.scorer === NO_SCORER && (pick.home > 0 || pick.away > 0)) warns.push("You picked no goalscorer but your score has goals in it.");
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
      status.textContent = "Saved";
      return;
    }
    status.textContent = "Saving…";
    clearTimeout(timer);
    // Wait for typing to stop, and send one save at a time so they arrive in order.
    timer = setTimeout(() => {
      const latest = readCard(card);
      queue = queue.then(() => pushPick(id, latest)).then(
        () => { status.textContent = "Saved"; },
        (err) => { status.textContent = `Couldn't save online (${err.message}). It's kept on this device and I'll try again next time.`; }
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
  const next = list.find((m) => !isLocked(m));
  document.getElementById("summary").innerHTML =
    `${done} of ${list.length} picked` +
    (next ? ` · next pick locks in <strong class="countdown" data-kickoff="${Date.parse(next.utcDate)}" data-plain></strong>` : "") +
    (rel ? ` · scored <strong>${fmtDate(rel, { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</strong>` : "");
  tick();
}

// Update every countdown once a second. When a game kicks off, redraw so its card locks.
function tick() {
  let kickedOff = false;
  document.querySelectorAll(".countdown").forEach((el) => {
    const left = +el.dataset.kickoff - nowMs();
    if (left <= 0) kickedOff = true;
    el.textContent = "plain" in el.dataset ? timeLeft(left) : `Locks in ${timeLeft(left)}`;
    el.classList.toggle("soon", left < 3600e3);
  });
  if (kickedOff) render(currentMd);
}
setInterval(tick, 1000);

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
    box.innerHTML = `Signed in as <strong></strong> <button type="button" id="logout">Log out</button>`;
    box.querySelector("strong").textContent = acc.name;
    box.querySelector("#logout").onclick = () => {
      if (!confirm("Log out on this device? Your picks are still saved.")) return;
      leaveLeague();
      renderAccount();
      render(currentMd);
    };
    return;
  }
  box.innerHTML = `
    <form id="join">
      <strong>Join the league</strong>
      <input name="name" placeholder="Name" maxlength="20" required autocomplete="nickname">
      <input name="pin" type="password" placeholder="PIN" minlength="4" required autocomplete="current-password">
      <button type="submit">Go</button>
      <span class="err" aria-live="polite"></span>
    </form>
    <small>First time? Pick a name and a PIN (at least 4 characters). Use the same ones to sign in on your phone or laptop. Your name will show on the league table.</small>`;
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
    document.getElementById("summary").insertAdjacentText("beforeend", ` · Couldn't connect to the league (${err.message})`);
  }
})();
