// VIN decoding via NHTSA vPIC (free, no key). Provides basic specs only:
// it does not provide service history, mileage, or maintenance schedules.
// If NHTSA can't be reached, falls back to what the VIN itself encodes (year, maker).
import { decodeVinOffline } from './insights.js';

export async function decodeVin(vin) {
  const offline = decodeVinOffline(vin); // validates format and check digit
  const clean = offline.vin;
  let r;
  try {
    const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${clean}?format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(String(res.status));
    r = (await res.json()).Results?.[0] || {};
  } catch {
    if (!offline.make && !offline.year) throw new Error('The VIN service did not respond. You can enter details manually.');
    return { ...offline, note: 'The VIN service didn’t respond, so only the year and maker were read from the VIN itself. Please add the model.' };
  }
  const out = {
    vin: clean,
    year: r.ModelYear ? Number(r.ModelYear) : null,
    make: titleCase(r.Make),
    model: r.Model || '',
    trim: r.Trim || '',
    engine: [r.DisplacementL && `${Number(r.DisplacementL).toFixed(1)}L`, r.EngineCylinders && `${r.EngineCylinders}-cyl`, r.FuelTypePrimary]
      .filter(Boolean).join(' '),
  };
  if (!out.make && !out.model) throw new Error('We couldn’t decode that VIN. You can enter details manually.');
  return out;
}

function titleCase(s = '') {
  return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}
