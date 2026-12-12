// Keyword-based service categorization, shared by the offline extractor and
// used to sanity-check categories coming back from the AI.
const RULES = [
  ['oil_change', /\boil\b|lube|synthetic/i],
  ['tire_rotation', /rotat/i],
  ['alignment', /align/i],
  ['tires', /\btires?\b|tyre|mount.*balance|balance/i],
  ['brakes', /brake|rotor|pad|caliper/i],
  ['battery', /battery/i],
  ['cabin_filter', /cabin/i],
  ['air_filter', /air filter|engine filter/i],
  ['wipers', /wiper/i],
  ['spark_plugs', /spark plug/i],
  ['belts', /belt|hose/i],
  ['fluids', /coolant|antifreeze|transmission fluid|brake fluid|flush|fluid/i],
  ['inspection', /inspect|emission|smog/i],
  ['diagnostic', /diagnos|scan|check engine/i],
];

export function categorize(text = '') {
  for (const [cat, re] of RULES) if (re.test(text)) return cat;
  return 'repair';
}
