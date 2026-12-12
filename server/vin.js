// VIN decoding via NHTSA vPIC (free, no key). Provides basic specs only:
// it does not provide service history, mileage, or maintenance schedules.
export async function decodeVin(vin) {
  const clean = String(vin || '').trim().toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(clean)) throw new Error('A VIN is 17 letters and numbers (no I, O or Q).');
  const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${clean}?format=json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('The VIN service did not respond. You can enter details manually.');
  const r = (await res.json()).Results?.[0] || {};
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
