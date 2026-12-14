// M4: PricingRecord -> PlanRecord. Splits budget by genre, favours reach per rupee, checks ad lengths per medium.
// A length the medium does not allow is planned at the nearest allowed length unless the planner says otherwise.
import { randomUUID } from 'node:crypto';
import { mock } from '../data';
import type { BriefRecord, BudgetStatus, GenreRequest, InventoryRecord, InventoryRow, LengthCheck, LengthDecision, Medium, PlanLine, PlanRecord, PriceOption, PricingRecord } from '../types';
import { reachFactor } from './m0-knowledge';

export const lengthKey = (medium: Medium, seconds: number) => `${medium}|${seconds}`;

const lengthRule = (medium: Medium) => mock.allowedLengths.find((a) => a.medium === medium)!;
const nearestAllowed = (medium: Medium, seconds: number) => {
  const rule = lengthRule(medium);
  return Math.min(rule.maxSeconds, Math.max(rule.minSeconds, seconds));
};

export function lineAmount(line: Pick<PlanLine, 'medium' | 'units' | 'rate' | 'adLength'>) {
  return Math.round(line.medium === 'ott' ? line.units * line.rate : line.units * (line.adLength / 10) * line.rate);
}

export function budgetStatus(brief: BriefRecord, lines: PlanLine[]): BudgetStatus {
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const min = brief.budget.min!;
  const max = brief.budget.max!;
  return { total, target: brief.budget.mediaBudget!, min, max, state: total > max ? 'over' : total < min ? 'under' : 'within' };
}

export function checkAdLengths(brief: BriefRecord, lines: PlanLine[]): LengthCheck[] {
  const pairs = new Map<string, { medium: Medium; seconds: number }>();
  for (const genre of brief.genres) {
    for (const length of brief.adLengths) pairs.set(lengthKey(genre.medium, length.seconds), { medium: genre.medium, seconds: length.seconds });
  }
  for (const line of lines) pairs.set(lengthKey(line.medium, line.adLength), { medium: line.medium, seconds: line.adLength });
  return [...pairs.values()].map(({ medium, seconds }) => {
    const rule = lengthRule(medium);
    return { medium, seconds, minSeconds: rule.minSeconds, maxSeconds: rule.maxSeconds, ok: seconds >= rule.minSeconds && seconds <= rule.maxSeconds, nearestSeconds: nearestAllowed(medium, seconds) };
  }).sort((a, b) => a.medium.localeCompare(b.medium) || b.seconds - a.seconds);
}

function setSlots(line: PlanLine, rows: InventoryRow[]) {
  const dates = rows.map((row) => row.date).sort();
  line.slotIds = rows.map((row) => row.id);
  line.startDate = dates[0] ?? null;
  line.endDate = dates[dates.length - 1] ?? null;
}

// Assigns real inventory rows to lines, spread evenly across dates. Each linear break takes one spot from this brief.
export function assignSlots(lines: PlanLine[], inventory: InventoryRecord): string | null {
  const used = new Set<string>();
  const impressionsLeft = new Map<string, number>();
  const ordered = [...lines].sort((a, b) => b.adLength - a.adLength);
  for (const line of ordered) {
    const rows = inventory.free.filter((row) => row.channelId === line.channelId && row.timeBand === line.timeBand);
    if (line.medium === 'ott') {
      let remaining = line.units;
      const picked = new Set<InventoryRow>();
      const take = (row: InventoryRow, wanted: number) => {
        const available = impressionsLeft.get(row.id) ?? row.impressionsAvailable ?? 0;
        const taken = Math.min(available, wanted, remaining);
        if (taken <= 0) return;
        impressionsLeft.set(row.id, available - taken);
        picked.add(row);
        remaining -= taken;
      };
      // Spread across the dates first, then fill whatever a full row could not take.
      rows.forEach((row, index) => take(row, Math.ceil(remaining / (rows.length - index))));
      rows.forEach((row) => take(row, remaining));
      if (remaining > 0) return `${line.channelName} ${line.timeBand} does not have enough free impressions for this plan.`;
      setSlots(line, [...picked]);
      continue;
    }
    const candidates = rows.filter((row) => !used.has(row.id) && (row.secondsAvailable ?? 0) >= line.adLength);
    if (candidates.length < line.units) return `${line.channelName} ${line.timeBand} has ${candidates.length} free breaks left for ${line.adLength} sec, and this line needs ${line.units}.`;
    const picked = Array.from({ length: line.units }, (_, i) => candidates[Math.floor((i * candidates.length) / line.units)]);
    setSlots(line, picked);
    picked.forEach((row) => used.add(row.id));
  }
  return null;
}

export function newLine(option: PriceOption, adLength: number, units: number): PlanLine {
  const line: PlanLine = {
    id: randomUUID(), channelId: option.channelId, channelName: option.channelName, genre: option.genre, medium: option.medium,
    timeBand: option.timeBand, adLength, unitType: option.medium === 'ott' ? 'impressions' : 'spots', units,
    rateUnit: option.rateUnit, cardRate: option.cardRate, rate: option.chosenRate, rateSource: option.rateSource, amount: 0, slotIds: [], startDate: null, endDate: null, adjustedFrom: [],
  };
  line.amount = lineAmount(line);
  return line;
}

const score = (option: PriceOption) => (option.reachThousands * reachFactor(option.timeBand)) / option.chosenRate;

function planLinear(genreBudget: number, options: PriceOption[], lengths: { seconds: number; sharePct: number }[], inventory: InventoryRecord) {
  const longest = Math.max(...lengths.map((l) => l.seconds));
  const capacity = (o: PriceOption) => inventory.free.filter((row) => row.channelId === o.channelId && row.timeBand === o.timeBand && (row.secondsAvailable ?? 0) >= longest).length;
  const avgSeconds = lengths.reduce((sum, l) => sum + (l.seconds * l.sharePct) / 100, 0);
  const totalScore = options.reduce((sum, o) => sum + score(o), 0);
  const ranked = [...options].sort((a, b) => score(b) - score(a));
  const spots = new Map<PriceOption, Map<number, number>>();
  let spent = 0;

  for (const option of ranked) {
    const share = genreBudget * (score(option) / totalScore);
    const count = Math.min(capacity(option), Math.floor(share / ((option.chosenRate * avgSeconds) / 10)));
    const byLength = new Map<number, number>();
    let left = count;
    lengths.forEach((length, index) => {
      const units = index === lengths.length - 1 ? left : Math.min(left, Math.round((count * length.sharePct) / 100));
      byLength.set(length.seconds, units);
      left -= units;
      spent += units * (length.seconds / 10) * option.chosenRate;
    });
    spots.set(option, byLength);
  }

  // Spend what proportional shares left over: longest ads first on the best-value options.
  const byLongest = [...lengths].sort((a, b) => b.seconds - a.seconds);
  for (const length of byLongest) {
    for (const option of ranked) {
      const cost = (length.seconds / 10) * option.chosenRate;
      const byLength = spots.get(option)!;
      let booked = [...byLength.values()].reduce((sum, n) => sum + n, 0);
      while (spent + cost <= genreBudget && booked < capacity(option)) {
        byLength.set(length.seconds, (byLength.get(length.seconds) ?? 0) + 1);
        spent += cost;
        booked++;
      }
    }
  }

  const lines: PlanLine[] = [];
  for (const [option, byLength] of spots) {
    for (const [seconds, units] of byLength) if (units > 0) lines.push(newLine(option, seconds, units));
  }
  return lines;
}

function planOtt(genreBudget: number, options: PriceOption[], lengths: { seconds: number; sharePct: number }[]) {
  const totalScore = options.reduce((sum, o) => sum + score(o), 0);
  const ranked = [...options].sort((a, b) => score(b) - score(a));
  const impressions = new Map(ranked.map((o) => [o, Math.min(o.freeUnits, Math.floor((genreBudget * (score(o) / totalScore)) / o.chosenRate))]));
  let spent = ranked.reduce((sum, o) => sum + impressions.get(o)! * o.chosenRate, 0);
  for (const option of ranked) {
    const extra = Math.min(option.freeUnits - impressions.get(option)!, Math.floor((genreBudget - spent) / option.chosenRate));
    if (extra > 0) {
      impressions.set(option, impressions.get(option)! + extra);
      spent += extra * option.chosenRate;
    }
  }
  const lines: PlanLine[] = [];
  for (const [option, total] of impressions) {
    let left = Math.floor(total / 1000) * 1000;
    lengths.forEach((length, index) => {
      const units = index === lengths.length - 1 ? left : Math.round((total * length.sharePct) / 100000) * 1000;
      left -= units;
      if (units > 0) lines.push(newLine(option, length.seconds, units));
    });
  }
  return lines;
}

// Applies the length rules for one medium. Lengths moved to the same allowed length are merged.
function plannedLengths(brief: BriefRecord, medium: Medium, decisions: Record<string, LengthDecision>) {
  const merged = new Map<number, { seconds: number; sharePct: number; from: number[] }>();
  for (const length of brief.adLengths) {
    const nearest = nearestAllowed(medium, length.seconds);
    const decision = nearest === length.seconds ? 'keep' : decisions[lengthKey(medium, length.seconds)] ?? 'adjust';
    if (decision === 'remove') continue;
    const seconds = decision === 'adjust' ? nearest : length.seconds;
    const entry = merged.get(seconds) ?? { seconds, sharePct: 0, from: [] };
    entry.sharePct += length.sharePct;
    if (seconds !== length.seconds) entry.from.push(length.seconds);
    merged.set(seconds, entry);
  }
  return [...merged.values()];
}

function planGenre(genre: GenreRequest, genreBudget: number, brief: BriefRecord, pricing: PricingRecord, inventory: InventoryRecord, lengthDecisions: Record<string, LengthDecision>): { lines: PlanLine[]; note?: string } {
  const options = pricing.options.filter((o) => o.genre === genre.genre);
  const lengths = plannedLengths(brief, genre.medium, lengthDecisions);
  if (!options.length) return { lines: [], note: `No free ${genre.genre} inventory was found for this brief.` };
  if (!lengths.length) return { lines: [], note: `All ${genre.genre} ad lengths were removed by the planner, so its budget is unspent.` };
  const totalShare = lengths.reduce((sum, l) => sum + l.sharePct, 0);
  const shares = lengths.map((l) => ({ seconds: l.seconds, sharePct: (l.sharePct / totalShare) * 100 }));
  const lines = genre.medium === 'ott' ? planOtt(genreBudget, options, shares) : planLinear(genreBudget, options, shares, inventory);
  lines.forEach((line) => { line.adjustedFrom = lengths.find((l) => l.seconds === line.adLength)?.from ?? []; });
  return { lines };
}

export function buildPlan(brief: BriefRecord, inventory: InventoryRecord, pricing: PricingRecord, lengthDecisions: Record<string, LengthDecision>): PlanRecord {
  const budgets = new Map(brief.genres.map((g) => [g.genre, (brief.budget.mediaBudget! * g.sharePct) / 100]));
  const planAll = () => brief.genres.map((genre) => ({ genre, ...planGenre(genre, budgets.get(genre.genre)!, brief, pricing, inventory, lengthDecisions) }));
  const spent = (result: { lines: PlanLine[] }) => result.lines.reduce((sum, line) => sum + line.amount, 0);
  let results = planAll();
  const notes: string[] = [];

  // A genre can run out of clear breaks. If that drops the plan below the allowed range, its unspent money moves to genres with room.
  if (results.reduce((sum, r) => sum + spent(r), 0) < brief.budget.min!) {
    const isShort = (r: (typeof results)[number]) => budgets.get(r.genre.genre)! - spent(r) > budgets.get(r.genre.genre)! * 0.01;
    const short = results.filter(isShort);
    const roomy = results.filter((r) => !isShort(r));
    const unplaced = short.reduce((sum, r) => sum + budgets.get(r.genre.genre)! - spent(r), 0);
    if (roomy.length) {
      const roomyShare = roomy.reduce((sum, r) => sum + r.genre.sharePct, 0);
      roomy.forEach((r) => budgets.set(r.genre.genre, budgets.get(r.genre.genre)! + (unplaced * r.genre.sharePct) / roomyShare));
      results = planAll();
      notes.push(`${short.map((r) => r.genre.genre).join(', ')} ran out of clear breaks at these rates, so ₹${Math.round(unplaced).toLocaleString('en-IN')} moved to ${roomy.map((r) => r.genre.genre).join(', ')} to stay in budget.`);
    }
  }

  const lines = results.flatMap((r) => r.lines);
  results.forEach((r) => { if (r.note) notes.push(r.note); });
  const shortfall = assignSlots(lines, inventory);
  if (shortfall) notes.push(shortfall);
  return { lines, budget: budgetStatus(brief, lines), lengthChecks: checkAdLengths(brief, lines), notes };
}
