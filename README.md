# Fantasy Golf

A salary cap fantasy golf league. Teams pick 4 golfers for each of 12 big
tournaments, earn those golfers' prize money, and the top teams on the money
list play a three-event FedEx playoff.

## Run it on your computer

Needs Node 24 or newer. There are no packages to install.

```bash
npm start
```

Open http://localhost:3000 and use the setup code printed in the terminal.

```bash
npm test
```

## Put it online (GitHub + Railway)

### 1. Push to GitHub

Create an empty **private** repository on github.com (no README), then run these
in this folder, using your repository's address in the fourth command:

```bash
git init -b main
```

```bash
git add .
```

```bash
git commit -m "Fantasy golf app"
```

```bash
git remote add origin https://github.com/YOUR-NAME/fantasy-golf.git
```

```bash
git push -u origin main
```

### 2. Deploy on Railway

1. In Railway, create a new project and choose **Deploy from GitHub repo**.
   Railway builds it with the included `Dockerfile`.
2. **Add a volume** to the service with mount path `/data` (right-click the
   project canvas, or press Cmd+K). The league is saved there. Without a volume
   the app refuses to start, so the first deploy may fail until you add it.
3. In the service's **Variables**, add `SETUP_CODE` with a long code only you know.
4. Under **Settings > Networking**, choose **Generate Domain**.
5. Optional: set the healthcheck path to `/api/health`.
6. Under the volume's **Backups** tab, turn on a daily backup.
7. Open your address, create the league with your setup code, and share the
   invite code from the Commissioner page.

Keep it to one replica. After the first deploy, each `git push` redeploys the
app and the league data stays on the volume.

## Running the league

Each tournament:

1. **Field**: Commissioner > pick the tournament > paste `name, salary` lines, or
   load the starter list and edit it.
2. **Picks**: members choose 4 golfers under the cap until the lock time. Other
   teams' picks stay hidden until then.
3. **Payouts**: after the event, paste the leaderboard or `name  $amount` lines,
   check the matches, and post. The money list updates.

Playoffs open once all regular season tournaments have results. Post each
playoff event's results before the next one locks.

## Rules you can change (Commissioner page)

| Rule | Default |
| --- | --- |
| Salary cap | $100 |
| Golfers per lineup | 4 |
| Playoff teams | 8 |
| Advance after playoff event 1 / 2 | 6 / 4 |
| Champion | Most money at the final event |

Ties are broken by playoff money, then regular season finish.

## Check before the season

- The 2027 dates and lock times are approximate. Compare them with the official
  PGA Tour schedule. The BMW Championship venue is left blank because sources
  disagreed.
- Golfer salaries are made-up starting values, and the golfer list is not a real
  tournament field.
- Payouts are entered by the commissioner; there is no live scoring feed.
