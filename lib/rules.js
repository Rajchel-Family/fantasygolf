// League rules: money list, playoff qualification and cuts, lineup checks.

const sum = (list) => list.reduce((a, b) => a + b, 0);

// teams: [{ id, teamName, ownerName }]
// tournaments: [{ id, stage, isFinal }]
// earnings: Map of `${teamId}:${tournamentId}` -> dollars
export function standings(teams, tournaments, earnings, league) {
  const earned = (teamId, tId) => earnings.get(`${teamId}:${tId}`) ?? 0;
  const regular = tournaments.filter((t) => t.stage === 0);
  const finished = regular.filter((t) => t.isFinal);

  const moneyList = teams
    .map((team) => {
      const weeks = finished.map((t) => earned(team.id, t.id));
      return { ...team, money: sum(weeks), bestWeek: Math.max(0, ...weeks) };
    })
    .sort((a, b) => b.money - a.money || b.bestWeek - a.bestWeek || a.teamName.localeCompare(b.teamName))
    .map((row, i) => ({ ...row, rank: i + 1 }));

  const regularComplete = regular.length > 0 && finished.length === regular.length;
  const cutSizes = [league.playoffTeams, league.advanceAfter1, league.advanceAfter2];

  const rounds = [];
  let alive = regularComplete ? moneyList.slice(0, cutSizes[0]) : null;
  const totals = new Map();
  let champion = null;

  for (let stage = 1; stage <= 3; stage++) {
    const events = tournaments.filter((t) => t.stage === stage);
    const complete = alive !== null && events.length > 0 && events.every((t) => t.isFinal);
    let rows = null;
    if (alive) {
      rows = alive.map((team) => {
        const week = sum(events.filter((t) => t.isFinal).map((t) => earned(team.id, t.id)));
        const total = (totals.get(team.id) ?? 0) + week;
        totals.set(team.id, total);
        return { id: team.id, teamName: team.teamName, ownerName: team.ownerName, seed: team.rank, week, total };
      });
      const score = (r) => (stage === 3 && league.championBy === 'final_event' ? r.week : r.total);
      // Ties go to the better regular season finish.
      rows.sort((a, b) => score(b) - score(a) || b.total - a.total || a.seed - b.seed);
    }
    const advancing = stage < 3 ? cutSizes[stage] : 1;
    rounds.push({ stage, complete, advancing, teams: rows });
    if (!complete) {
      alive = null;
      continue;
    }
    if (stage < 3) {
      const keep = new Set(rows.slice(0, advancing).map((r) => r.id));
      alive = alive.filter((t) => keep.has(t.id));
    } else {
      champion = rows[0] ?? null;
    }
  }

  return { moneyList, regularComplete, playoffSpots: cutSizes[0], rounds, champion };
}

// Returns null when the team may set a lineup, otherwise the reason it may not.
export function eligibilityProblem(table, stage, teamId) {
  if (stage === 0) return null;
  const round = table.rounds[stage - 1];
  if (!round.teams) {
    return stage === 1
      ? 'Playoff picks open once every regular season tournament has final results.'
      : 'Picks open once the previous playoff event has final results.';
  }
  return round.teams.some((t) => t.id === teamId) ? null : 'Your team is not in this playoff event.';
}

// field: Map of golferId -> price
export function lineupProblem(golferIds, field, league) {
  if (!Array.isArray(golferIds) || golferIds.length !== league.rosterSize) {
    return `Pick exactly ${league.rosterSize} golfers.`;
  }
  if (new Set(golferIds).size !== golferIds.length) return 'You can only pick a golfer once.';
  if (!golferIds.every((id) => field.has(id))) return 'One of those golfers is not in this field.';
  const cost = sum(golferIds.map((id) => field.get(id)));
  if (cost > league.salaryCap) return `That lineup costs $${cost}, over the $${league.salaryCap} cap.`;
  return null;
}
