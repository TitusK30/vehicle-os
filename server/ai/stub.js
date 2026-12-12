// Offline AI provider: deterministic, no network, no key. It reads text-based
// invoices with simple rules and answers assistant questions directly from the
// user's records. Clearly labeled in the UI as "Offline mode".
import { categorize } from './categorize.js';
import { pdfToText } from './pdftext.js';
import { CATEGORY_LABELS } from '../maintenance.js';

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

function findDate(text) {
  let m = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return iso(m[1], m[2], m[3]);
  m = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/);
  if (m) return iso(m[3].length === 2 ? '20' + m[3] : m[3], m[1], m[2]);
  m = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d{2})/i);
  if (m) return iso(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2]);
  return null;
}
const iso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const money = s => Number(String(s).replace(/[$,\s]/g, ''));

export function parseInvoiceText(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const uncertain = [];

  const date = findDate(text);
  if (!date) uncertain.push('date');

  const mi = text.match(/(?:mileage|odometer|odo|miles(?: in)?)\s*[:#]?\s*([\d,]{3,8})/i);
  const mileage = mi ? money(mi[1]) : null;
  if (mileage == null) uncertain.push('mileage');

  let total = null;
  for (const l of lines) {
    if (/sub\s*-?total/i.test(l)) continue;
    const t = l.match(/(?:grand total|total due|amount due|balance due|total)\b[^\d$]*\$?\s*([\d,]+\.\d{2})/i);
    if (t) total = money(t[1]);
  }

  const shopLine = lines.find(l => !/invoice|receipt|estimate|date|phone|tel|www\.|@|^\d/i.test(l) && l.length > 2);
  const shop = shopLine || '';
  if (!shop) uncertain.push('shop');

  const lineItems = [];
  for (const l of lines) {
    if (/total|tax|balance|amount due|paid|change due|mileage|odometer/i.test(l)) continue;
    const m = l.match(/^(.*?[A-Za-z].*?)\s+\$?\s*([\d,]+\.\d{2})\s*$/);
    if (m) {
      const description = m[1].replace(/\s{2,}/g, ' ').replace(/[.\-:]+$/, '').trim();
      lineItems.push({ description, category: categorize(description), amount: money(m[2]) });
    }
  }
  const tax = (text.match(/\btax\b[^\d$]*\$?\s*([\d,]+\.\d{2})/i) || [])[1];
  if (total == null && lineItems.length) {
    total = Math.round((lineItems.reduce((s, i) => s + i.amount, 0) + (tax ? money(tax) : 0)) * 100) / 100;
    uncertain.push('total');
  }
  if (total == null) uncertain.push('total');

  const documentType = /estimate|quote/i.test(text) ? 'estimate' : (lineItems.length || total ? 'repair_invoice' : 'other');
  const cats = [...new Set(lineItems.map(i => i.category))];
  const summary = lineItems.length
    ? `${cats.map(c => CATEGORY_LABELS[c] || c).join(', ')}${shop ? ` at ${shop}` : ''}.`
    : 'We could not find line items. Please add the details below.';

  return {
    documentType, shop, date, mileage, total, lineItems, summary,
    confidence: uncertain.length === 0 ? 'medium' : 'low',
    uncertainFields: uncertain,
  };
}

export const stubProvider = {
  name: 'offline',
  label: 'Offline mode',

  async extractDocument({ buffer, mime }) {
    let text = '';
    if (mime === 'application/pdf') text = pdfToText(buffer);
    else if (mime.startsWith('text/')) text = buffer.toString('utf8');
    if (!text.trim()) {
      return {
        documentType: 'other', shop: '', date: null, mileage: null, total: null, lineItems: [],
        summary: 'Offline mode can’t read photos or scanned PDFs. Add the details below, or turn on AI in Profile.',
        confidence: 'low', uncertainFields: ['shop', 'date', 'mileage', 'total'],
      };
    }
    return parseInvoiceText(text);
  },

  async answer({ question, context, vehicleId }) {
    return answerFromRecords(question, context, vehicleId);
  },
};

// ---- Rule-based assistant, grounded only in the user's records ----

const fmt$ = n => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function answerFromRecords(question, ctx, vehicleId) {
  const q = question.toLowerCase();
  const vehicles = vehicleId ? ctx.vehicles.filter(v => v.id === vehicleId) : ctx.vehicles;
  if (!vehicles.length) return { answer: 'Add a vehicle first, and I’ll answer from its records.', sourceIds: [] };
  const vIds = new Set(vehicles.map(v => v.id));
  const label = id => ctx.vehicles.find(v => v.id === id)?.label || 'your vehicle';
  const services = ctx.services.filter(s => vIds.has(s.vehicleId)).sort((a, b) => b.date.localeCompare(a.date));
  const expenses = ctx.expenses.filter(e => vIds.has(e.vehicleId));
  const reminders = ctx.reminders.filter(r => vIds.has(r.vehicleId) && r.status === 'open');
  const safety = /brake|steer|tire|overheat|airbag|smoke|grind|squeal|warning light|safe to drive/.test(q)
    ? '\n\nIf you notice symptoms like grinding, pulling, overheating or warning lights, please have a professional inspect the vehicle. I can’t judge whether it’s safe to drive from records alone.' : '';

  const catHit = Object.entries(CATEGORY_LABELS).find(([k, l]) =>
    q.includes(l.toLowerCase().split(' ')[0]) || q.includes(k.replace('_', ' ')));

  // "When were my brakes last serviced?"
  if (catHit && /last|when|recent/.test(q)) {
    const [cat, catLabel] = catHit;
    const hit = services.find(s => s.categories?.includes(cat));
    if (!hit) return { answer: `I don’t see any recorded ${catLabel.toLowerCase()} work for ${vehicles.length === 1 ? label(vehicles[0].id) : 'your vehicles'}. If it was done, you can upload the invoice and I’ll add it.${safety}`, sourceIds: [] };
    return { answer: `The last recorded ${catLabel.toLowerCase()} work on ${label(hit.vehicleId)} was on ${fmtDate(hit.date)}${hit.mileage ? ` at ${hit.mileage.toLocaleString()} miles` : ''}${hit.shop ? `, at ${hit.shop}` : ''}.${safety}`, sourceIds: [hit.id] };
  }

  // "What was done?" / "What does my last invoice say?"
  if (/what (was|got) done|last service|invoice say|replaced|recent work|what did .* do/.test(q)) {
    const s = services[0];
    if (!s) return { answer: 'There’s no service history yet. Upload an invoice and I’ll build the timeline for you.', sourceIds: [] };
    const items = s.lineItems?.length ? s.lineItems.map(i => `• ${i.description}${i.amount != null ? ` (${fmt$(i.amount)})` : ''}`).join('\n') : `• ${s.title}`;
    return { answer: `Most recent service on ${label(s.vehicleId)}, ${fmtDate(s.date)}${s.shop ? ` at ${s.shop}` : ''}:\n${items}${s.cost != null ? `\nTotal: ${fmt$(s.cost)}` : ''}${safety}`, sourceIds: [s.id] };
  }

  // "What's coming up?"
  if (/coming up|upcoming|next|due|need|maintenance/.test(q)) {
    const order = { due: 0, soon: 1, later: 2 };
    const list = reminders.sort((a, b) => order[a.state] - order[b.state] || (a.dueDate || '').localeCompare(b.dueDate || '')).slice(0, 4);
    if (!list.length) return { answer: 'Nothing is scheduled right now.', sourceIds: [] };
    const lines = list.map(r => `• ${r.title}${vehicles.length > 1 ? ` (${label(r.vehicleId)})` : ''}: ${r.state === 'due' ? 'due now' : 'due'}${r.dueMiles ? ` around ${r.dueMiles.toLocaleString()} mi` : ''}${r.dueMiles && r.dueDate ? ' or' : ''}${r.dueDate ? ` by ${fmtDate(r.dueDate)}` : ''}${r.basis === 'guideline' ? ' (general guideline)' : ''}`);
    const hasGuideline = list.some(r => r.basis === 'guideline');
    return { answer: `Here’s what’s coming up:\n${lines.join('\n')}${hasGuideline ? '\n\nGeneral guidelines aren’t manufacturer schedules, so check your owner’s manual for exact intervals.' : ''}${safety}`, sourceIds: list.map(r => r.id) };
  }

  // "What did I spend?"
  if (/spen[dt]|cost|how much|expense/.test(q)) {
    const year = new Date().getFullYear();
    const scoped = /this year|year/.test(q) ? expenses.filter(e => e.date.startsWith(String(year))) : expenses;
    const repairsOnly = /repair|maint/.test(q);
    const rows = repairsOnly ? scoped.filter(e => ['maintenance', 'repair'].includes(e.category)) : scoped;
    if (!rows.length) return { answer: 'I don’t see any matching expenses yet.', sourceIds: [] };
    const sum = rows.reduce((s, e) => s + e.amount, 0);
    const byCat = {};
    for (const e of rows) byCat[e.category] = (byCat[e.category] || 0) + e.amount;
    const breakdown = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `• ${c[0].toUpperCase() + c.slice(1)}: ${fmt$(v)}`).join('\n');
    return { answer: `You’ve recorded ${fmt$(sum)} in ${repairsOnly ? 'maintenance and repairs' : 'expenses'}${/year/.test(q) ? ` in ${year}` : ''}${vehicles.length === 1 ? ` for ${label(vehicles[0].id)}` : ''}.\n${breakdown}\n\nThis only includes what’s been recorded in the app.`, sourceIds: rows.slice(0, 6).map(e => e.id) };
  }

  if (/mile|odometer/.test(q)) {
    const v = vehicles[0];
    return { answer: v.currentMiles != null ? `${v.label} was last recorded at ${v.currentMiles.toLocaleString()} miles${v.milesDate ? ` on ${fmtDate(v.milesDate)}` : ''}.` : 'No mileage recorded yet.', sourceIds: [] };
  }

  return {
    answer: `In offline mode I can answer from your records: what was done, when something was last serviced, what’s coming up, and what you’ve spent. Turn on AI in Profile for open-ended questions.${safety}`,
    sourceIds: [],
  };
}
