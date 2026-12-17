# Setting up the shared league

The site works without this, saving picks only in each person's browser. These steps switch on
sign-in and the leaderboard so friends can play. It takes about 10 minutes and it's free.

## 1. Make a Supabase project
1. Sign up at https://supabase.com and click **New project**. Any name and region will do. Save the database password somewhere, though the game doesn't need it.
2. When the project is ready, open **SQL Editor → New query**, paste the whole of
   [`supabase-setup.sql`](supabase-setup.sql), and click **Run**. It should say "Success".

## 2. Put the public details in `config.json`
In Supabase, open **Project Settings → API** (or click **Connect**). Copy:
- **Project URL**, which looks like `https://abcdefgh.supabase.co`
- the **anon / public** key (or the **publishable** key on newer projects)

Put them in `config.json` on GitHub and commit:
```json
{
  "supabaseUrl": "https://abcdefgh.supabase.co",
  "supabaseAnonKey": "eyJ...your anon key..."
}
```
The anon key is safe to be public: it can only call the sign-in and save-pick functions, and
those check the name and PIN and refuse picks after kick-off.

## 3. Give GitHub the secret key
On the same Supabase page, copy the **service_role** key (or the **secret** key on newer projects).
**Never put this one in `config.json` or any file.** It can read every pick.

On GitHub: **Settings → Secrets and variables → Actions → New repository secret**
- Name: `SUPABASE_SERVICE_KEY`
- Value: the service_role key

## 4. Run the workflow once
Go to **Actions → Update API Data → Run workflow**. This loads the kick-off times into
Supabase. Picks can't be saved until it has run. After that, it keeps things up to date every 6 hours.

## 5. Invite your friends
Send them the site link. Each person types a name and a PIN on the **Make picks** page.
- A new name creates a new player. The same name and PIN logs in on any phone or computer.
- Names are shown on the leaderboard, which is in the public repo, so use nicknames.
- Nobody can see anyone else's picks on the site, and picks can't be changed after kick-off.
- PINs are stored scrambled (hashed), but this is a game for friends, not a bank: don't reuse a real password.

## How the leaderboard updates
Each run of the workflow grades every matchday whose grading time has passed and writes
`leaderboard.json`. Rounds are scored at 10:00 UTC: on the Monday after the round (Tuesday if
there's a Monday night game), or on the Friday after a midweek round. The 10:17 UTC run makes
the new scores appear shortly after grading opens.

## Good to know
- Free Supabase projects pause after a week with no activity. The workflow talks to it every 6 hours, which keeps it awake.
- To remove a player: Supabase → **Table Editor → players**, delete the row. Their picks go with it.
- Forgotten PIN: delete the player as above and they can join again with the same name. Their old picks are lost.
