import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeVinOffline, fuelStats, projectDue, milesPerDayOf, spendTrend } from '../server/insights.js';

test('offline VIN decoding reads maker, year and check digit', () => {
  const h = decodeVinOffline('1HGCM82633A004352');
  assert.equal(h.make, 'Honda');
  assert.equal(h.year, 2003);
  const t = decodeVinOffline('5YJ3E1EA2KF317000');
  assert.equal(t.make, 'Tesla');
  assert.equal(t.year, 2019);
  assert.throws(() => decodeVinOffline('1HGCM82693A004352'), /doesn’t add up/);
  assert.throws(() => decodeVinOffline('ABC'), /17 letters/);
});

test('MPG ignores the first tank and spans partial fill-ups', () => {
  const s = fuelStats([
    { id: 'a', date: '2026-01-01', miles: 1000, gallons: 12, total: 40, fullTank: false },
    { id: 'b', date: '2026-01-05', miles: 1100, gallons: 3, total: 10, fullTank: true },
    { id: 'c', date: '2026-01-10', miles: 1350, gallons: 10, total: 35 },
  ]);
  assert.equal(s.avgMpg, 25);
  assert.equal(s.series.length, 1);
  assert.equal(s.fuelCostPerMile, 0.14);
});

test('mileage reminders get an estimated date from driving pace', () => {
  const pace = milesPerDayOf([{ date: '2026-01-01', miles: 10000 }, { date: '2026-01-31', miles: 11200 }]);
  assert.equal(pace, 40);
  const now = new Date('2026-02-01T12:00:00');
  assert.deepEqual(projectDue({ dueMiles: 12400 }, 11200, pace, now), { date: '2026-03-03', estimated: true });
  assert.deepEqual(projectDue({ dueMiles: 12400, dueDate: '2026-02-15' }, 11200, pace, now), { date: '2026-02-15', estimated: false });
  assert.equal(spendTrend([], 12, now).length, 12);
});
