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
3. **Payouts**: after the event, choose **Load from Slash Golf** (or paste the
   leaderboard or `name  $amount` lines), check the matches, and post. The money
   list updates.

Playoffs open once all regular season tournaments have results. Post each
playoff event's results before the next one locks.

## Live leaderboard

Live scores and prize money come from the Slash Golf **Live Golf Data** API.

### Add your key

1. Sign up through the link on https://slashgolf.dev and subscribe to the free
   Basic plan on RapidAPI. The plan allows going over its limit, so check what
   overages cost before subscribing.
2. In Railway, add a variable named `GOLF_API_KEY` with your RapidAPI key. Keep
   the key out of this repository. Without it, live scoring is simply off.

### How it behaves

- The **Leaderboard** page has two tabs for the current tournament. **Fantasy**
  ranks teams by what they would earn if it ended now; click a team to see its
  golfers. **Tournament** lists the golfers. Other teams' golfers and totals are
  hidden until the lock, and money shown during play is a projection until the
  commissioner posts results.
- To stay inside the free plan's 250 monthly requests, the app asks at most once
  every 20 minutes during play, saves every answer, and stops at 240 requests in
  any 31 days. `GOLF_API_MONTHLY_LIMIT` changes that cap. Other apps using the
  same key are not counted.
- The app matches the event by name. If it picks none or the wrong one, choose
  it on the tournament's Commissioner page.
- Official earnings usually appear a few hours after a tournament ends. Then
  **Load from Slash Golf** fills in the results for you to check and post.
- If an event has no earnings, save a **payout table** (one amount per line,
  first place first); ties are split for you.
  `events/hero-world-challenge-payouts-2025.txt` has the 2025 Hero amounts.
- Pasting results by hand always works.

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
- Always check loaded payouts against an official source before posting.
