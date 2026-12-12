// General maintenance guidelines. These are NOT manufacturer schedules: they are
// labeled as general guidance everywhere they appear, and users can edit or
// remove them. A licensed OEM schedule provider can replace this list later.
export const CATEGORIES = [
  'oil_change', 'tire_rotation', 'tires', 'brakes', 'battery', 'fluids',
  'air_filter', 'cabin_filter', 'wipers', 'belts', 'spark_plugs', 'inspection',
  'alignment', 'diagnostic', 'repair', 'other',
];

export const CATEGORY_LABELS = {
  oil_change: 'Oil change', tire_rotation: 'Tire rotation', tires: 'Tires', brakes: 'Brakes',
  battery: 'Battery', fluids: 'Fluids', air_filter: 'Engine air filter', cabin_filter: 'Cabin air filter',
  wipers: 'Wiper blades', belts: 'Belts & hoses', spark_plugs: 'Spark plugs', inspection: 'Inspection',
  alignment: 'Wheel alignment', diagnostic: 'Diagnostic', repair: 'Repair', other: 'Other',
};

export const GUIDELINES = [
  { category: 'oil_change', title: 'Oil change', intervalMiles: 5000, intervalMonths: 6 },
  { category: 'tire_rotation', title: 'Tire rotation', intervalMiles: 7500, intervalMonths: 6 },
  { category: 'brakes', title: 'Brake inspection', intervalMiles: 12000, intervalMonths: 12 },
  { category: 'air_filter', title: 'Engine air filter', intervalMiles: 15000, intervalMonths: 18 },
  { category: 'cabin_filter', title: 'Cabin air filter', intervalMiles: 15000, intervalMonths: 12 },
  { category: 'battery', title: 'Battery check', intervalMiles: null, intervalMonths: 12 },
  { category: 'wipers', title: 'Wiper blades', intervalMiles: null, intervalMonths: 12 },
];

export const GUIDELINE_NOTE = 'General guideline, not a manufacturer schedule. Check your owner’s manual.';

function addMonths(dateStr, months) {
  const d = new Date(dateStr);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function seedReminders(db, vehicle, currentMiles) {
  const today = new Date().toISOString().slice(0, 10);
  for (const g of GUIDELINES) {
    db.insert('reminders', {
      vehicleId: vehicle.id, userId: vehicle.userId, title: g.title, category: g.category,
      intervalMiles: g.intervalMiles, intervalMonths: g.intervalMonths,
      // Without a known last service we anchor on today, so nothing shows as overdue.
      dueMiles: g.intervalMiles && currentMiles != null ? currentMiles + g.intervalMiles : null,
      dueDate: g.intervalMonths ? addMonths(today, g.intervalMonths) : null,
      basis: 'guideline', status: 'open',
    });
  }
}

// After a confirmed service, move matching reminders forward from that service.
export function advanceReminders(db, vehicleId, categories, serviceDate, serviceMiles) {
  const changed = [];
  for (const r of db.all('reminders', r => r.vehicleId === vehicleId && categories.includes(r.category) && r.status !== 'na')) {
    changed.push(db.update('reminders', r.id, nextDue(r, serviceDate, serviceMiles)));
  }
  return changed;
}

// Where a reminder goes after the work is done on `date` at `miles`.
export function nextDue(r, date, miles) {
  const patch = { lastDoneDate: date, lastDoneMiles: miles ?? null, status: 'open' };
  if (r.intervalMonths) patch.dueDate = addMonths(date, r.intervalMonths);
  if (r.intervalMiles && miles != null) patch.dueMiles = miles + r.intervalMiles;
  if (!r.intervalMonths && !r.intervalMiles) patch.status = 'done';
  return patch;
}

// "due" | "soon" | "later". Ordinary maintenance is never shown as an alarm.
export function reminderState(r, currentMiles) {
  const now = Date.now();
  let state = 'later';
  if (r.dueDate) {
    const days = (new Date(r.dueDate) - now) / 864e5;
    if (days <= 0) state = 'due'; else if (days <= 30) state = 'soon';
  }
  if (r.dueMiles != null && currentMiles != null) {
    const left = r.dueMiles - currentMiles;
    if (left <= 0) state = 'due'; else if (left <= 750 && state === 'later') state = 'soon';
  }
  return state;
}
