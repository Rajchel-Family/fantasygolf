// Turns pasted text (spreadsheets, leaderboards, typed lists) into field and payout rows.

const EXTRA_LETTERS = { ø: 'o', æ: 'ae', å: 'a', ß: 'ss', đ: 'd', ł: 'l' };

export function nameKey(name) {
  return String(name)
    .toLowerCase()
    .replace(/[øæåßđł]/g, (c) => EXTRA_LETTERS[c])
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[.'’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const lines = (text) => String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// Field lines: "Name" or "Name, 25" or "Name<tab>$25".
export function parseField(text) {
  const rows = [];
  const errors = [];
  const seen = new Set();
  for (const line of lines(text)) {
    const m = line.match(/^(.*?)(?:\s*[,\t;|]\s*|\s+)\$?(\d{1,3}(?:,\d{3})+|\d+)$/);
    const name = (m ? m[1] : line).replace(/[,;|]+$/, '').trim();
    const price = m ? Number(m[2].replace(/,/g, '')) : null;
    const key = nameKey(name);
    if (!/[a-z]/.test(key) || name.length > 80 || /\d|\$/.test(name)) {
      errors.push(`Could not read: "${line}"`);
    } else if (price !== null && (price < 1 || price > 1_000_000)) {
      errors.push(`Price out of range: "${line}"`);
    } else if (!seen.has(key)) {
      seen.add(key);
      rows.push({ name, key, price });
    }
  }
  return { rows, errors };
}

function findMoney(line) {
  const dollar = [...line.matchAll(/\$\s*([\d,]+)(?:\.\d+)?/g)];
  if (dollar.length) return Number(dollar.at(-1)[1].replace(/,/g, ''));
  // Without a "$", only the number ending the line counts, so scores and
  // positions are not mistaken for money.
  const end = line.match(/(?:^|[\s,;|])(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/);
  if (!end) return null;
  const value = Number(end[1].replace(/,/g, ''));
  return value === 0 || value >= 1000 ? value : null;
}

// Payout table lines, first place first: "$1,000,000" or "2nd  450,000".
export function parsePayoutTable(text) {
  const amounts = [];
  for (const line of lines(text)) {
    const m = line.match(/(?:^|[\s,;|:$])(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/);
    if (!m) return { amounts: [], error: `Could not read an amount: "${line}"` };
    const amount = Number(m[1].replace(/,/g, ''));
    if (amount > (amounts.at(-1) ?? Infinity)) return { amounts: [], error: `List amounts from highest to lowest. Check: "${line}"` };
    amounts.push(amount);
  }
  if (amounts.length > 200) return { amounts: [], error: 'A payout table can have at most 200 places.' };
  return { amounts, error: null };
}

// field: [{ golferId, name }]
export function parseResults(text, field) {
  const candidates = field
    .map((g) => ({ ...g, key: ` ${nameKey(g.name)} ` }))
    .sort((a, b) => b.key.length - a.key.length);
  const matched = new Map();
  const unmatched = [];
  const errors = [];
  const noMoney = new Set();
  for (const line of lines(text)) {
    const amount = findMoney(line);
    const haystack = ` ${nameKey(line)} `;
    const golfer = candidates.find((g) => haystack.includes(g.key));
    if (!golfer) {
      if (amount) unmatched.push(line);
    } else if (amount === null) {
      noMoney.add(golfer); // e.g. a missed cut
    } else if (matched.has(golfer.golferId)) {
      errors.push(`${golfer.name} appears more than once`);
    } else {
      matched.set(golfer.golferId, { golferId: golfer.golferId, name: golfer.name, payout: amount });
    }
  }
  const warnings = [...noMoney].filter((g) => !matched.has(g.golferId))
    .map((g) => `No payout read for ${g.name}, so they get $0.`);
  return { rows: [...matched.values()].sort((a, b) => b.payout - a.payout), unmatched, errors, warnings };
}
