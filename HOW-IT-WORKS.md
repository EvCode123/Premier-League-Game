# How PL Predictor works

A guide to the code, for debugging. It starts from the original project and builds outward.

## 1. The original code, and what was kept

The project started with four working pieces:
- **`.github/workflows/data.yml`** ran every day at 09:17 UTC on GitHub's servers.
- **`fetch-matches.js`** was a 15-line script the workflow ran. It called football-data.org's `/competitions/PL/matches` with the `FOOTBALL_DATA_TOKEN` secret and saved the reply as `matches.json`.
- The workflow then committed `matches.json` back to the repo as "Update standings".
- **`index.html`, `sketch.js` and `style.css`** were a leftover p5.js page from the slither.io project. `sketch.js` was empty.

**That loop is still the backbone.** GitHub Actions fetches data and commits it as JSON files into the repo. GitHub Pages serves the repo as a website. The browser pages read those JSON files. Nothing runs a server of its own, which is why it's free.

The empty `sketch.js` and the p5.js link were deleted and the pages replaced. Everything else grew out of the original fetch script and workflow.

## 2. The big picture 

```
GitHub Action (every 6 hours, plus half-time and full-time of each game)
 ├─ fetch-matches.js     → football-data.org → matches.json, standings.json, teams.json, scorer-history.json
 └─ build-leaderboard.js → Supabase (everyone's picks) → leaderboard.json
        ↓ committed to the repo, served by GitHub Pages
Browser pages: index.html, results.html, leaderboard.html, table.html
 ├─ read those JSON files
 └─ save picks: localStorage (always) + Supabase (if the league is set up)
```

There are two kinds of code:
- **Node scripts** that only run inside the GitHub Action: `fetch-matches.js` and `build-leaderboard.js`.
- **Browser scripts** that only run on the website: `app.js`, `predict.js`, `results.js`, `leaderboard-view.js` and `table-view.js`.
- **`scoring.js`** is the one file used by both.

## 3. `fetch-matches.js`: the original script, extended

**Part 1 is the original code**, tidied into a `get()` helper. It downloads `/matches` and writes `matches.json`.

**Part 2: the Premier League table.** It calls `/competitions/PL/standings` (free) and saves the overall table (position, played, won, drawn, lost, goals and points) to `standings.json`. It's in `try/catch` too.

**Part 3: squads.** It calls `/competitions/PL/teams` and keeps only each team's id, name, crest and squad (id, name, position). That goes into `teams.json` and fills the goalscorer dropdowns. It's wrapped in `try/catch`, so a failure here only prints a warning.

**Part 4: the scorer snapshots.** This is the trickiest part. Goal-by-goal data costs money on football-data.org, but the season top-scorer table (`/scorers?limit=500`) is free. So the script saves a copy of that table each time a matchday finishes:

- It groups matches by matchday.
- A matchday gets a snapshot only if **all** its games are done (finished, postponed or cancelled) and **no game from a later round has kicked off yet**. That second check matters: if the next round had already started, the table would include goals from the wrong week.
- Snapshots are never overwritten. `if (history.snapshots[md]) continue;` skips matchdays that already have one.

Grading then compares two snapshots (section 5). If a player had 3 goals after matchday 15 and 4 after matchday 16, he scored in matchday 16.

**Debugging:** if goalscorer picks show "n/a" on the results page, a snapshot is missing. Open `scorer-history.json` and check that both matchday N and N−1 are there. The usual cause is the workflow not running between the last game of one round and the first game of the next.

**Guard against bad API data:** football-data.org sometimes glitches and sends games that were already played back as "not started" with no score. `keepFinishedResults()` compares the new data with the `matches.json` we already have. If a game has already kicked off, has the same kick-off time, and its status went backwards (finished → in play → not started), we keep our old copy. The workflow log shows an "API sent … keeping our … copy" warning when this happens. Real postponements come through as `POSTPONED` or with a new kick-off time, so they still update.

It also counts a game as an old copy when the API's own `lastUpdated` time for that game is earlier than the one we already have. When the `/matches` reply is an old copy, `main()` waits 20 seconds and asks again, up to 3 tries, and sends a `Cache-Control: no-cache` header. If every try is old:
- **Matches:** it keeps our copies of the affected games.
- **Goalscorers:** it skips the goalscorer snapshots for that run.

Two more checks catch old copies:
- **Scorers table:** goal totals only ever go up, so a table with fewer goals than last time (`lastGoalCount`) is treated as old.
- **League table:** one with fewer games played than ours is ignored.

**"Updated … ago" on live games:** each game being played gets a `checkedAt` time when we save it. A game the guard kept keeps its older time, so the label stays honest. On the Make picks, Results and Table pages, live games show "Playing now · Updated 12 min ago". `updatedAgo()` in `app.js` writes that label, and a timer refreshes it every 30 seconds. Older `matches.json` files only have `fetchedAt`, the time of the whole update, so the pages fall back to that.

**Goalscorers game by game (`perGameScorers()`):** the free plan doesn't say who scored in each game, so we compare the top scorers table before and after each game:
- **Before:** in the 48 hours before kick-off, every update saves the two teams' players' goal totals in `scorer-history.json` → `before[matchId]`. It only does this once each team's previous game finished at least 3 hours ago, so those goals are already counted in the table.
- **After:** once the game is finished, any player from those two teams whose total went up scored. We wait until the goals found add up to the final score, because the table can lag a little. After 5 hours we give up waiting, because own goals never add up. The result goes in `games[matchId]`, and `should-update.js` keeps the 15-minute checks running until it's there.
- **Backup "before":** if a game has no "before" copy of its own, `beforeFromSnapshot()` uses the previous matchday's snapshot instead, as long as neither team has played any other game since it was taken.
- **Grading:** `gradeMatchday()` in `scoring.js` uses `games[matchId]` when it exists. If a game has no "before" copy (for example the updates before kick-off were skipped), it falls back to the matchday snapshots, which are ready once the whole round is over.

## 4. `data.yml`: the original workflow, extended

The changes from the original:
- **Schedule:** `17 4,10,16,22 * * *`, so it runs every 6 hours instead of once a day. That makes it much more likely to catch the gap between rounds for snapshots. The 10:17 run lands just after scoring opens at 10:00 UTC.
- **Half-time and full-time updates:** a second schedule, `*/15 * * * *`, starts a quick check every 15 minutes. `should-update.js` looks at the `matches.json` we already have and only lets the update go ahead when:
  - **Half-time:** a game passed 50 minutes after kick-off since the last update. `fetch-matches.js` saves the time of each update as `fetchedAt` in `matches.json`.
  - **Full-time:** a game is 115+ minutes past kick-off and we don't have it as finished yet. This keeps updating every 15 minutes until the result is in, for up to 4 hours after kick-off.

  Otherwise the run stops after a few seconds without calling the API. The 6-hour runs and the Run button always update. GitHub often starts scheduled runs a few minutes late, so updates can land 5–20 minutes after half-time or full-time.
- **`concurrency`:** only one update runs at a time, and each pulls before pushing, so two runs can't clash.
- **New step:** `node build-leaderboard.js`, with `SUPABASE_SERVICE_KEY` from secrets. It's marked `continue-on-error: true`, so if Supabase breaks, the match data still gets committed.
- **`git add`** now includes `teams.json`, `scorer-history.json` and `leaderboard.json`. Starter versions of each file are committed, because `git add` errors on files that don't exist.
- The commit message, bot identity and "only commit if something changed" check are unchanged.

## 5. `scoring.js`: the rules (website and Action share this)

One copy of the rules means the results page and the leaderboard can never disagree. The trick that lets one file work in both places is at the bottom: under Node it sets `module.exports`, and in a browser it attaches the functions to `window`.

- **`POINTS`:** 10 each for result, exact score, goalscorer and half-time, so 40 per match. **`CLOSE_SCORE`** is the 5 points for a score that's one goal away. Change the numbers here and both pages follow.
- **`resultOf(home, away)`:** turns two numbers into `"HOME_TEAM"`, `"AWAY_TEAM"` or `"DRAW"`. These match the words football-data.org uses in `score.winner`, so picks and results can be compared directly.
- **`releaseTime(list)`** decides when a matchday gets scored:
  1. Take the last kick-off of the round and add 2.5 hours for the game to finish.
  2. If that last kick-off was on a Tuesday, Wednesday or Thursday, it's a **midweek round** and gets scored on Friday. Otherwise it gets scored on a Monday or Tuesday.
  3. Jump to 10:00 UTC on the day the last game ends, or the next day if that's already past.
  4. Step forward a day at a time until it lands on one of the allowed days.

  So a midweek round is scored Friday, a weekend round Monday, and a round ending with a Monday-night game Tuesday. Postponed games are ignored.
- **`scorersForMatchday(history, md)`:** subtracts the snapshot for `md − 1` from the snapshot for `md`. Anyone whose goals went up scored that week. It returns `null` if either snapshot is missing.
- **`gradeMatch(m, pick, scorers)`** scores one game:
  - **Postponed or cancelled:** `void`. Worth nothing, and doesn't count towards the maximum.
  - **Not finished:** `pending`.
  - **Result and half-time:** straight comparisons with `score.winner` and `score.halfTime`.
  - **Score:** adds up how many goals your pick is off by, for both teams together. 0 off gets 10 points, 1 off gets 5, and anything more gets 0. So 3–1 against a real 2–1 is one goal off (5 points), but 3–2 against 2–1 is two off (0).
  - **Goalscorer:**
    - "No goalscorer" is right if the game ended 0–0. That can be checked without snapshots.
    - Otherwise it's right if the player is in that week's scorers **and** plays for one of the two teams. The team check stops a player's goal in another game counting.
    - If the snapshots are missing, the scorer part gives `null`, shown as "later" during a gameweek or "n/a" once it's scored. It scores nothing, but the game is still out of 40.
- **`gradeMatchday(data, md, picks, now)`** grades a whole round. It also enforces **"a pick only counts if it was saved before kick-off"** by comparing the pick's `savedAt` with the match's `utcDate`. A round is `released` once `now` is past the scoring time **and** every game is finished or void.

## 6. The browser pages

Each page loads `scoring.js`, then `app.js`, then its own script.

### `app.js`: shared helpers

- **`NOW`** is the current time, but `?now=2026-12-22T12:00:00Z` in the address bar overrides it. `nowMs()` is the same clock but keeps ticking forward, which the countdowns use. **This is the main debugging tool:** it shows what the site looks like on grading day, or after kick-off, without waiting.
- **`loadData()`** fetches the three JSON files in parallel and builds lookup tables: matches by matchday, teams by id.
- **Picks in the browser** (`loadPicks`, `savePick`) live in `localStorage` under `pl-predictor-picks-v1`. That's a JSON object keyed by match id, like `{ "560695": { winner, home, away, halftime, scorer, savedAt } }`.
- **`isLocked(m)`:** a match is locked once its kick-off has passed or its status isn't `SCHEDULED`/`TIMED`.
- **`currentMatchday()`:** the first matchday with an unlocked game. The picks page opens on that one.
- **Supabase part:**
  - `loadConfig()` reads `config.json`.
  - `onlineEnabled()` is false while it's empty, and then the whole league feature switches off.
  - `rpc(fn, args)` makes one POST request to `https://<project>.supabase.co/rest/v1/rpc/<function>`. That's how the site calls the database functions in section 7.
  - `joinLeague()` signs you in, stores `{name, pin}` in `localStorage`, and flags existing local picks as `unsynced`.
  - `pushPick()` saves one pick to the server.
  - `syncPicks()` runs on page load. It uploads anything flagged `unsynced` for games that haven't started, then downloads your picks from the server. That's how picks follow you to a new phone.

### `predict.js`: Make picks

- **`matchCard()`** builds the HTML for one match. If it's locked, every input is disabled.
- **`wireCard()`** attaches the click and typing handlers:
  - Typing a score fills in the result for you.
  - Every change saves to `localStorage` immediately.
  - If you're signed in, it waits until you stop typing for half a second, then sends one save to Supabase. Saves go one at a time, so they can't arrive out of order.
  - If a save fails, the pick stays flagged `unsynced` and retries on the next visit.
- **Countdowns:** each open match shows "Locks in …", and the top line shows when the next pick locks. `tick()` updates them every second, turning red in the last hour. When a game kicks off, it redraws the page so that card locks without a refresh.
- **`checkWarnings()`** shows warnings like "your score and result don't match". They're just warnings; it still saves.
- **`renderAccount()`** shows either the join form or "Signed in as…".

### `results.js`: Results

It opens on the latest matchday that has a finished game and is still in progress or that you picked for, or else the upcoming one. A finished matchday with no picks on this device says so, and suggests joining the league to load picks made on another device. Otherwise there are three states:
- **Nothing played yet:** "gets scored on …".
- **Gameweek in progress:** your **points so far** from the finished games, with a note that they aren't final. Unplayed games show their kick-off time. Goalscorer picks show "later", because the scorer snapshot can only be taken once the whole round is over. (A "No goalscorer" pick on a 0–0 is the exception and scores straight away.) These don't count towards the season totals yet, but the leaderboard shows everyone's points so far in a separate table.
- **Scored:** the final total, with goalscorer points included.

The line at the top adds up only the scored matchdays.

### `table-view.js`: Table

The real Premier League table, plus every result from the last two gameweeks.
- **The table** comes from `standings.json`. If that's empty (before the workflow has saved it), `computeTable()` works it out from the finished games in `matches.json`: 3 points for a win, 1 for a draw, sorted by points, then goal difference, then goals scored. The official version is better because it includes things like point deductions.
- **The coloured position numbers:** green for the top 4, red for the bottom 3 (relegation).
- **"Last 5"** comes from `formByTeam()`, which reads each team's last five finished games in `matches.json`, oldest on the left.
- **The two gameweeks:** the latest gameweek with at least one finished game, and the one before it. Games not played yet show their kick-off time, and live games show "Playing now".

### `leaderboard-view.js`: Leaderboard

This page just displays `leaderboard.json`. Ties share a rank, and your own row is highlighted.

Only the **top 10** are listed in each table, so the page stays quick even with thousands of players. If you're signed in and outside the top 10, your own place and points show under the table, after a "…" row.

It has two parts:
- **Matchday N so far:** shown while a gameweek is in progress. One column per finished game shows each player's points and short pick. Tapping a cell shows their full pick: result, score, half-time and goalscorer. It loads `matches.json` and `teams.json` to show team and player names. These points don't count towards the season totals.
- **Season:** final scores only, from matchdays that have been scored. Player names go through `esc()`, because friends type them, and someone could otherwise type HTML into their name and break the page.

## 7. Supabase: the shared league

### `supabase-setup.sql`

Run this once in Supabase. It creates three tables:
- **`players`:** name, plus the PIN stored as a bcrypt hash, so the PIN itself is never saved.
- **`matches`:** match id and kick-off time.
- **`picks`:** one row per player per match, with `updated_at` set by the database clock.

The important security idea is that **the website can't touch the tables at all**. That's what `revoke all … from anon` does. The website can only call three functions, which check everything themselves:
- **`join_or_login(name, pin)`:** if the name is new, it creates the player. If the name exists, it checks the PIN. Names don't care about capitals, so "evan" logs in as "Evan".
- **`save_pick(...)`:** checks the PIN, then refuses the pick if `now() >= kickoff`. The database clock decides, so someone changing their computer's clock can't cheat.
- **`get_my_picks(name, pin)`:** returns only your own picks.

Nobody can read anyone else's picks before games, because no function returns them.

### `build-leaderboard.js` (runs in the Action)

1. If `config.json` or the secret is missing, it prints "skipping" and stops.
2. It uploads every match's kick-off time to the `matches` table. **This is how the database knows when to lock picks**, and why the workflow has to run once before anyone can save.
3. It downloads all players and picks using the secret service key, which can read everything. Supabase returns at most 1000 rows per request, so `getAll()` pages through.
4. It grades every released matchday for every player using `scoring.js`, and writes `leaderboard.json`.
5. It only writes full rows for the top 10. Everyone else goes in `ranks`, a short list of each player's rank and total, so the page can show your own place.
6. For a gameweek in progress that has at least one finished game, it also writes `live`: each player's points so far and their picks for the finished games. Picks are locked at kick-off, so showing them gives nothing away.

Setup steps are in [`LEAGUE-SETUP.md`](LEAGUE-SETUP.md).

## 8. Where to look when something goes wrong

- **No new results:** the Actions tab → Update API Data. A red "fetch-matches" step usually means the football-data.org token or its rate limit.
- **Goalscorer always "n/a":** `scorer-history.json` is missing matchday N or N−1 (section 3).
- **Table page shows no "Updated" date:** `standings.json` is still empty, so it's using the worked-out table. Look for "Could not update standings.json" in the workflow log.
- **"Squads aren't loaded yet":** `teams.json` is empty or the squads call failed. Look for "Could not update teams.json" in the workflow log.
- **"Couldn't save online" on the picks page:**
  - "Wrong name or PIN": a typo, or someone else already has that name.
  - "Unknown match": the workflow hasn't uploaded kick-offs yet. Run it once.
  - "Picks are locked": the game has kicked off.
  - Anything else: open the browser's developer tools (F12) → Network → `save_pick`.
- **Leaderboard not updating:** the workflow log → "build-leaderboard" step. "Skipping" means `config.json` or the secret isn't set. A `401`/`403` error means the secret key is wrong.
- **Results page and leaderboard disagree:** they shouldn't, since both use `scoring.js`. Check whether the pick was saved after kick-off; the database's `updated_at` is what counts.
- **Testing a future date:** add `?now=...` to any page's address.
- **Start fresh on a device:** in developer tools → Application → Local Storage, delete the two `pl-predictor-…` keys.
- **Testing locally:** open the pages through a local server (`python3 -m http.server`), not by double-clicking the file, or the JSON files won't load.

There's also a leftover in `results.js`: the `LABEL` constant near the top isn't used anywhere, and it's safe to delete.

## Browser caching (`?v=12`)

Each page loads its scripts and `style.css` with a version tag, for example `scoring.js?v=12`. Browsers keep saved copies of files, so after you change a `.js` or `.css` file, bump that number in all four `.html` files (e.g. to `?v=13`). That makes everyone's browser download the new file instead of using the old one.
