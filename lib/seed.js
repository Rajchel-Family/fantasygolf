// Starting data for a new league. The commissioner can edit all of it in the app.

// 2027 dates. Lock times are approximate first tee times, stored in UTC.
// stage 0 = regular season; 1-3 = FedEx playoff events.
export const SCHEDULE = [
  ['AT&T Pebble Beach Pro-Am', 'Pebble Beach, CA', '2027-02-04T15:00:00Z', 0],
  ['The Genesis Invitational', 'Riviera CC, CA', '2027-02-18T15:00:00Z', 0],
  ['THE PLAYERS Championship', 'TPC Sawgrass, FL', '2027-03-11T12:00:00Z', 0],
  ['Arnold Palmer Invitational', 'Bay Hill, FL', '2027-03-18T11:00:00Z', 0],
  ['Masters Tournament', 'Augusta National, GA', '2027-04-08T11:30:00Z', 0],
  ['RBC Heritage', 'Harbour Town, SC', '2027-04-15T11:00:00Z', 0],
  ['Truist Championship', 'Quail Hollow, NC', '2027-05-13T11:00:00Z', 0],
  ['PGA Championship', 'PGA Frisco, TX', '2027-05-20T12:00:00Z', 0],
  ['the Memorial Tournament', 'Muirfield Village, OH', '2027-06-03T11:00:00Z', 0],
  ['U.S. Open', 'Pebble Beach, CA', '2027-06-17T13:30:00Z', 0],
  ['Travelers Championship', 'TPC River Highlands, CT', '2027-06-24T11:00:00Z', 0],
  ['The Open Championship', 'St Andrews, Scotland', '2027-07-15T05:30:00Z', 0],
  ['FedEx St. Jude Championship', 'TPC Southwind, TN', '2027-08-12T12:00:00Z', 1],
  ['BMW Championship', '', '2027-08-19T12:00:00Z', 2],
  ['TOUR Championship', 'East Lake, GA', '2027-08-26T15:00:00Z', 3],
];

// Sample salaries against a $100 cap. These are starting guesses, not official
// prices; adjust them before each tournament.
export const GOLFERS = [
  ['Scottie Scheffler', 46], ['Rory McIlroy', 39], ['Xander Schauffele', 33],
  ['Tommy Fleetwood', 32], ['Collin Morikawa', 30], ['Justin Thomas', 28],
  ['Ludvig Aberg', 29], ['Russell Henley', 28], ['J.J. Spaun', 25],
  ['Robert MacIntyre', 26], ['Viktor Hovland', 25], ['Patrick Cantlay', 25],
  ['Cameron Young', 29], ['Ben Griffin', 24], ['Sepp Straka', 22],
  ['Hideki Matsuyama', 25], ['Justin Rose', 23], ['Keegan Bradley', 21],
  ['Harris English', 21], ['Matt Fitzpatrick', 27], ['Shane Lowry', 21],
  ['Sam Burns', 22], ['Maverick McNealy', 19], ['Corey Conners', 19],
  ['Chris Gotterup', 24], ['Jordan Spieth', 20], ['Si Woo Kim', 20],
  ['Akshay Bhatia', 18], ['Andrew Novak', 15], ['Brian Harman', 15],
  ['Daniel Berger', 17], ['Jason Day', 16], ['Michael Kim', 13],
  ['Nick Taylor', 14], ['Sungjae Im', 16], ['Tom Kim', 13],
  ['Min Woo Lee', 17], ['Adam Scott', 15], ['Aaron Rai', 16],
  ['Taylor Pendrith', 14], ['Wyndham Clark', 18], ['Max Homa', 13],
  ['Tony Finau', 13], ['Lucas Glover', 12], ['Denny McCarthy', 12],
  ['Davis Thompson', 12], ['J.T. Poston', 13], ['Billy Horschel', 11],
  ['Kurt Kitayama', 15], ['Rickie Fowler', 15], ['Ryan Fox', 12],
  ['Jacob Bridgeman', 16], ['Michael Brennan', 11], ['Ryan Gerard', 14],
  ['Alex Noren', 17], ['Marco Penge', 13], ['Nicolai Hojgaard', 14],
  ['Rasmus Hojgaard', 12], ['Bryson DeChambeau', 31], ['Jon Rahm', 32],
  ['Tyrrell Hatton', 22], ['Brooks Koepka', 17], ['Patrick Reed', 16],
  ['Cameron Smith', 11],
];
