// Pure helpers shared by the server and the phone edition (scripts/build-phone.mjs
// inlines this file, so it must not import anything): fuel economy, spending
// trends, reminder dates and calendar files, and an offline VIN decoder.

const isoDay = d => d.toLocaleDateString('en-CA'); // local YYYY-MM-DD
const round = (n, p = 2) => Math.round(n * 10 ** p) / 10 ** p;

// ---------- fuel ----------
// MPG uses the full-to-full method: miles between two full fill-ups divided by
// all fuel added after the first one, up to and including the second. Partial
// fill-ups count toward fuel but never close a segment on their own.
export function fuelStats(fills) {
  const rows = [...fills].filter(f => f.miles != null && f.gallons > 0).sort((a, b) => a.miles - b.miles || a.date.localeCompare(b.date));
  const series = [];
  let lastFull = null, gallonsSince = 0, costSince = 0;
  let segMiles = 0, segGallons = 0, segCost = 0;
  for (const f of rows) {
    if (lastFull != null) { gallonsSince += f.gallons; costSince += f.total || 0; }
    if (f.fullTank === false) continue;
    if (lastFull != null && f.miles > lastFull && gallonsSince > 0) {
      const miles = f.miles - lastFull;
      series.push({ id: f.id, date: f.date, miles, gallons: round(gallonsSince, 3), mpg: round(miles / gallonsSince, 1) });
      segMiles += miles; segGallons += gallonsSince; segCost += costSince;
    }
    lastFull = f.miles; gallonsSince = 0; costSince = 0;
  }
  const spent = fills.reduce((s, f) => s + (f.total || 0), 0);
  const gallons = fills.reduce((s, f) => s + (f.gallons || 0), 0);
  return {
    count: fills.length,
    totalSpent: round(spent),
    totalGallons: round(gallons, 1),
    avgPricePerGallon: gallons ? round(spent / gallons, 3) : null,
    avgMpg: segGallons ? round(segMiles / segGallons, 1) : null,
    lastMpg: series.length ? series[series.length - 1].mpg : null,
    fuelCostPerMile: segMiles ? round(segCost / segMiles, 3) : null,
    trackedMiles: segMiles,
    series,
    note: series.length ? 'Calculated between full-tank fill-ups.' : 'Log two full-tank fill-ups in a row to see your MPG.',
  };
}

// ---------- spending trend ----------
// One entry per calendar month for the last `months` months, oldest first.
export function spendTrend(expenses, months = 12, now = new Date()) {
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = isoDay(d).slice(0, 7);
    out.push({ month: key, label: d.toLocaleDateString('en-US', { month: 'short' }), year: d.getFullYear(), total: 0, byCategory: {} });
  }
  const at = Object.fromEntries(out.map(m => [m.month, m]));
  for (const e of expenses) {
    const m = at[String(e.date).slice(0, 7)];
    if (!m) continue;
    m.total = round(m.total + e.amount);
    m.byCategory[e.category] = round((m.byCategory[e.category] || 0) + e.amount);
  }
  return out;
}

// ---------- reminders: projected dates & calendar ----------
// Average miles per day from odometer readings at least two weeks apart.
export function milesPerDayOf(readings) {
  if (readings.length < 2) return null;
  const sorted = [...readings].sort((a, b) => a.date.localeCompare(b.date) || a.miles - b.miles);
  const first = sorted[0], last = sorted[sorted.length - 1];
  const days = (new Date(last.date) - new Date(first.date)) / 864e5;
  if (days < 14 || last.miles <= first.miles) return null;
  return (last.miles - first.miles) / days;
}

// When a reminder is likely due: its date, or an estimate from its mileage
// target and how much the car is driven, whichever comes first.
export function projectDue(r, currentMiles, perDay, now = new Date()) {
  let est = null;
  if (r.dueMiles != null && currentMiles != null && perDay) {
    const days = Math.max(0, Math.round((r.dueMiles - currentMiles) / perDay));
    est = isoDay(new Date(now.getTime() + days * 864e5));
  }
  if (r.dueDate && (!est || r.dueDate <= est)) return { date: r.dueDate, estimated: false };
  if (est) return { date: est, estimated: true };
  return { date: null, estimated: false };
}

const icsText = s => String(s ?? '').replace(/[\\;,]/g, c => '\\' + c).replace(/\r?\n/g, '\\n');
const icsDate = d => d.replaceAll('-', '');
function icsFold(line) {
  const parts = [];
  while (line.length > 74) { parts.push(line.slice(0, 74)); line = ' ' + line.slice(74); }
  parts.push(line);
  return parts.join('\r\n');
}

// An all-day calendar event per reminder, with an alert a week before and one
// at 9 AM on the day. Phones add these to the Calendar app, which then sends
// real notifications (the hosted app itself can't).
export function remindersIcs(items, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vehicle OS//Reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Car maintenance'];
  for (const it of items) {
    if (!it.date) continue;
    const next = new Date(it.date + 'T12:00:00'); next.setDate(next.getDate() + 1);
    lines.push('BEGIN:VEVENT', `UID:${it.id}-${icsDate(it.date)}@vehicle-os`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(it.date)}`, `DTEND;VALUE=DATE:${icsDate(isoDay(next))}`,
      `SUMMARY:${icsText(`${it.title} - ${it.vehicleLabel}`)}`, `DESCRIPTION:${icsText(it.note || '')}`, 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`${it.title} is coming up next week`)}`, 'TRIGGER:-P6DT15H', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`${it.title} is due today`)}`, 'TRIGGER:PT9H', 'END:VALARM',
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

// ---------- VIN (offline) ----------
// Reads what the VIN itself encodes: the maker (from the first 3 characters),
// the model year (10th) and the check digit (9th). Model, trim and engine are
// not decodable without a manufacturer database.
const VIN_WMI = {
  '1FA': 'Ford', '1FB': 'Ford', '1FC': 'Ford', '1FD': 'Ford', '1FM': 'Ford', '1FT': 'Ford', '1FU': 'Freightliner', '1FV': 'Freightliner', '1F1': 'Ford', '1ZV': 'Ford', '2FA': 'Ford', '2FM': 'Ford', '2FT': 'Ford', '3FA': 'Ford', '3FE': 'Ford', '3FM': 'Ford', '3FT': 'Ford', 'MAJ': 'Ford', 'WF0': 'Ford', 'NM0': 'Ford',
  '1LN': 'Lincoln', '2LM': 'Lincoln', '5LM': 'Lincoln', '3LN': 'Lincoln',
  '1G1': 'Chevrolet', '1GC': 'Chevrolet', '1GB': 'Chevrolet', '1GN': 'Chevrolet', '2G1': 'Chevrolet', '3G1': 'Chevrolet', '3GN': 'Chevrolet', '3GC': 'Chevrolet', 'KL7': 'Chevrolet', 'KL8': 'Chevrolet', 'KL1': 'Chevrolet',
  '1GT': 'GMC', '1GK': 'GMC', '2GT': 'GMC', '3GT': 'GMC', '3GK': 'GMC', '1G4': 'Buick', '2G4': 'Buick', '5GA': 'Buick', 'KL4': 'Buick', 'LRB': 'Buick', '1G6': 'Cadillac', '1GY': 'Cadillac', '1G8': 'Saturn', '1G2': 'Pontiac', '5GZ': 'Saturn', '1GM': 'Pontiac',
  '1C3': 'Chrysler', '2C3': 'Chrysler', '2C4': 'Chrysler', '1C4': 'Jeep', '1J4': 'Jeep', '1J8': 'Jeep', 'ZAC': 'Jeep', '1B3': 'Dodge', '1B7': 'Dodge', '2B3': 'Dodge', '1D7': 'Dodge', '2D3': 'Dodge', '3D7': 'Ram', '1C6': 'Ram', '3C6': 'Ram', '3C4': 'Dodge', '2C8': 'Chrysler',
  'JT2': 'Toyota', 'JT3': 'Toyota', 'JT4': 'Toyota', 'JT6': 'Lexus', 'JT8': 'Lexus', 'JTD': 'Toyota', 'JTE': 'Toyota', 'JTH': 'Lexus', 'JTJ': 'Lexus', 'JTK': 'Toyota', 'JTL': 'Toyota', 'JTM': 'Toyota', 'JTN': 'Toyota', '2T1': 'Toyota', '2T2': 'Lexus', '2T3': 'Toyota', '4T1': 'Toyota', '4T3': 'Toyota', '4T4': 'Toyota', '5TD': 'Toyota', '5TE': 'Toyota', '5TF': 'Toyota', '5TB': 'Toyota', '58A': 'Lexus', '5YF': 'Toyota', '3TM': 'Toyota', '3TY': 'Toyota',
  'JHM': 'Honda', 'JHL': 'Honda', '1HG': 'Honda', '2HG': 'Honda', '2HK': 'Honda', '3HG': 'Honda', '5FN': 'Honda', '5J6': 'Honda', '5J8': 'Acura', '19U': 'Acura', '19X': 'Honda', 'JH4': 'Acura', '2HN': 'Acura', '7FA': 'Honda',
  'JN1': 'Nissan', 'JN8': 'Nissan', '1N4': 'Nissan', '1N6': 'Nissan', '3N1': 'Nissan', '3N6': 'Nissan', '5N1': 'Nissan', '4N2': 'Nissan', 'JNK': 'Infiniti', 'JNR': 'Infiniti', '5N3': 'Infiniti',
  'JF1': 'Subaru', 'JF2': 'Subaru', '4S3': 'Subaru', '4S4': 'Subaru', 'JM1': 'Mazda', 'JM3': 'Mazda', '3MZ': 'Mazda', '3MV': 'Mazda', 'JA3': 'Mitsubishi', 'JA4': 'Mitsubishi', 'ML3': 'Mitsubishi', 'JS1': 'Suzuki', 'JS2': 'Suzuki', 'JS3': 'Suzuki',
  'KMH': 'Hyundai', '5NP': 'Hyundai', '5NM': 'Hyundai', 'KM8': 'Hyundai', '5XY': 'Kia', 'KNA': 'Kia', 'KND': 'Kia', '3KP': 'Kia', 'KMU': 'Genesis', 'KMT': 'Genesis',
  'WBA': 'BMW', 'WBS': 'BMW', 'WBX': 'BMW', 'WBY': 'BMW', '5UX': 'BMW', '5UJ': 'BMW', '4US': 'BMW', 'WMW': 'MINI', 'WDB': 'Mercedes-Benz', 'WDC': 'Mercedes-Benz', 'WDD': 'Mercedes-Benz', 'W1K': 'Mercedes-Benz', 'W1N': 'Mercedes-Benz', 'W1V': 'Mercedes-Benz', '4JG': 'Mercedes-Benz', '55S': 'Mercedes-Benz',
  'WAU': 'Audi', 'WA1': 'Audi', 'WUA': 'Audi', 'TRU': 'Audi', 'WVW': 'Volkswagen', 'WVG': 'Volkswagen', 'WV1': 'Volkswagen', 'WV2': 'Volkswagen', '1VW': 'Volkswagen', '3VW': 'Volkswagen', '3VV': 'Volkswagen', '1V2': 'Volkswagen', 'WP0': 'Porsche', 'WP1': 'Porsche',
  'YV1': 'Volvo', 'YV4': 'Volvo', '7JR': 'Volvo', 'LYV': 'Volvo', 'SAJ': 'Jaguar', 'SAL': 'Land Rover', 'SAD': 'Jaguar', 'ZAR': 'Alfa Romeo', 'ZFA': 'Fiat', '3C3': 'Fiat', 'ZFF': 'Ferrari', 'ZHW': 'Lamborghini', 'SCA': 'Rolls-Royce', 'SCB': 'Bentley', 'SCF': 'Aston Martin',
  '5YJ': 'Tesla', '7SA': 'Tesla', 'LRW': 'Tesla', 'XP7': 'Tesla', '7G2': 'Tesla', '7PD': 'Rivian', '50E': 'Lucid', 'LPS': 'Polestar', 'YSM': 'Polestar',
  '1HD': 'Harley-Davidson', 'JYA': 'Yamaha', 'JKA': 'Kawasaki', 'JH2': 'Honda',
};
const VIN_YEAR = 'ABCDEFGHJKLMNPRSTVWXY123456789';
const VIN_VAL = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export function vinCheckDigit(vin) {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (/\d/.test(vin[i]) ? Number(vin[i]) : VIN_VAL[vin[i]]) * VIN_WEIGHTS[i];
  const r = sum % 11;
  return r === 10 ? 'X' : String(r);
}

export function decodeVinOffline(vin, now = new Date()) {
  const clean = String(vin || '').trim().toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(clean)) throw new Error('A VIN is 17 letters and numbers (no I, O or Q).');
  const northAmerica = /^[1-5]/.test(clean);
  const checkOk = vinCheckDigit(clean) === clean[8];
  if (northAmerica && !checkOk) throw new Error('That VIN doesn’t add up. Check it for a mistyped character (it’s on the driver’s door frame or windshield).');
  let year = null;
  const yi = VIN_YEAR.indexOf(clean[9]);
  if (yi >= 0) {
    // The code repeats every 30 years. For North American cars a letter in
    // position 7 means 2010 or later; otherwise take the latest year that isn't in the future.
    year = 1980 + yi;
    const maxYear = now.getFullYear() + 1;
    if (northAmerica && /[A-Z]/.test(clean[6])) year += 30;
    else while (year + 30 <= maxYear) year += 30;
    if (year > maxYear) year -= 30;
  }
  const make = VIN_WMI[clean.slice(0, 3)] || '';
  return { vin: clean, year, make, model: '', trim: '', engine: '', checkDigitOk: checkOk };
}
