const fs = require("fs");
async function main() {
  const res = await fetch(
    "https://api.football-data.org/v4/competitions/PL/matches",
    { headers: { "X-Auth-Token": process.env.FOOTBALL_DATA_TOKEN } }
  );
  if (!res.ok) throw new Error(`API error ${res.status}`);

  const data = await res.json();
  fs.writeFileSync("matches.json", JSON.stringify(data, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1); 
});