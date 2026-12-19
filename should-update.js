// Runs first in the GitHub Action on the every-15-minutes check. It looks at the
// matches.json we already have and decides whether it's worth calling the API now:
//   - half-time: a game reached 50 minutes after kick-off since we last checked
//   - full-time: a game is 115+ minutes past kick-off and we don't have it as
//     finished yet (this keeps checking every 15 minutes until the result is in,
//     for up to 4 hours after kick-off)
//   - goalscorers: a game has finished but the top scorers table hasn't caught up
//     yet, so we don't know who scored (keeps checking for up to 5 hours)
// The every-6-hours runs and the manual Run button skip this check and always update.
// Prints run=true or run=false into GITHUB_OUTPUT for the later steps.
const fs = require("fs");

const MIN = 60 * 1000;
const HALF_TIME = 50 * MIN;   // 45 minutes plus a bit of stoppage time
const FULL_TIME = 115 * MIN;  // 90 minutes + 15 minute break + stoppage time
const GIVE_UP = 4 * 60 * MIN; // stop checking a game 4 hours after kick-off
const OVER = ["FINISHED", "AWARDED", "POSTPONED", "CANCELLED", "SUSPENDED"];

const now = process.env.NOW ? Date.parse(process.env.NOW) : Date.now(); // NOW is for testing only
const data = JSON.parse(fs.readFileSync("matches.json", "utf8"));
const lastChecked = data.fetchedAt ? Date.parse(data.fetchedAt) : 0;

// Games whose goalscorers we're still waiting to work out (see fetch-matches.js).
let history = {};
try { history = JSON.parse(fs.readFileSync("scorer-history.json", "utf8")); } catch { /* no file yet */ }
const SCORER_DEADLINE = 5 * 60 * MIN;

const reasons = [];
for (const m of data.matches || []) {
  const kickoff = Date.parse(m.utcDate);
  const since = now - kickoff;
  const name = `${m.homeTeam.shortName || m.homeTeam.name} v ${m.awayTeam.shortName || m.awayTeam.name}`;
  if (["FINISHED", "AWARDED"].includes(m.status) && since <= SCORER_DEADLINE &&
      history.before?.[m.id] && !history.games?.[m.id]) {
    reasons.push(`${name}: goalscorers`);
    continue;
  }
  if (since < HALF_TIME || since > GIVE_UP || OVER.includes(m.status)) continue;
  if (since >= FULL_TIME) reasons.push(`${name}: full-time`);
  else if (lastChecked < kickoff + HALF_TIME) reasons.push(`${name}: half-time`);
}

const run = reasons.length > 0;
console.log(run ? `Updating for ${reasons.join(", ")}` : "No game at half-time or full-time - skipping this check.");
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
