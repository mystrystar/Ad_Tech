// M3: InventoryRecord -> PricingRecord. Prices from the rate card, compares with last year, checks discount limits.
// Each conflict also gets a suggested answer. The plan is drafted on it, but it stays open until the planner decides.
import { mock } from '../data';
import type { BriefRecord, InventoryRecord, Medium, PriceOption, PricingRecord, RateChoice, RateDecision, RateRecommendation, TimeBand } from '../types';

export const rateKey = (channelId: string, timeBand: TimeBand) => `${channelId}|${timeBand}`;

const roundPct = (value: number) => Math.round(value * 10) / 10;

export function discountPct(cardRate: number, rate: number) {
  return roundPct(((cardRate - rate) / cardRate) * 100);
}

export function limitFor(channelId: string, genre: string) {
  const channel = mock.discountLimits.find((d) => d.scope === 'channel' && d.key === channelId);
  const byGenre = mock.discountLimits.find((d) => d.scope === 'genre' && d.key === genre);
  return channel?.maxDiscountPct ?? byGenre?.maxDiscountPct ?? 0;
}

export const formatRate = (value: number, medium: Medium) => (medium === 'ott' ? `₹${value} per impression` : `₹${value.toLocaleString('en-IN')} per 10 sec`);

// Lowest rate that stays within the limit, rounded up so it can never tip over.
function limitCapRate(cardRate: number, limitPct: number, medium: Medium) {
  const step = medium === 'ott' ? 0.01 : 100;
  return Number((Math.ceil(Number(((cardRate * (1 - limitPct / 100)) / step).toFixed(6))) * step).toFixed(2));
}

// Honour last year's rate when the limit allows it. Otherwise get as close as possible without needing two approvals.
function recommend(brief: BriefRecord, cardRate: number, lastYearRate: number, limitPct: number, medium: Medium): RateRecommendation {
  const discount = discountPct(cardRate, lastYearRate);
  const instruction = brief.rateInstruction.raw ?? 'same as last year';
  if (discount <= limitPct) {
    const fit = discount > 0 ? `${discount}% off the card, within the ${limitPct}% limit.` : 'It needs no discount.';
    return { choice: 'last_year', rate: lastYearRate, reason: `Follows the brief ("${instruction}"). ${fit}` };
  }
  const rate = limitCapRate(cardRate, limitPct, medium);
  return {
    choice: 'limit_cap', rate,
    reason: `Last year's ${formatRate(lastYearRate, medium)} is ${discount}% off the card, over the ${limitPct}% limit. ${formatRate(rate, medium)} is the closest rate that needs no extra approvals.`,
  };
}

function rateFor(decision: RateDecision, cardRate: number, lastYearRate: number | null, limitPct: number, medium: Medium) {
  if (decision.choice === 'manual' && decision.rate) return decision.rate;
  if (decision.choice === 'last_year' && lastYearRate !== null) return lastYearRate;
  if (decision.choice === 'limit_cap') return limitCapRate(cardRate, limitPct, medium);
  return cardRate;
}

export function priceInventory(brief: BriefRecord, inventory: InventoryRecord, decisions: Record<string, RateDecision>): PricingRecord {
  const pricing: PricingRecord = { options: [], unpriced: [] };
  const lengths = brief.adLengths.map((l) => l.seconds);

  for (const { channel, reachThousands } of inventory.eligibleChannels) {
    for (const timeBand of ['peak', 'slow'] as TimeBand[]) {
      const rows = inventory.free.filter((row) => row.channelId === channel.id && row.timeBand === timeBand);
      if (!rows.length) continue;

      const validRates = mock.rateCard.filter((r) =>
        r.channelId === channel.id && r.timeBand === timeBand && r.validFrom <= brief.startDate! && r.validTo >= brief.endDate!);
      const card = validRates.find((r) => r.adLength !== null && lengths.includes(r.adLength)) ?? validRates[0];
      const liveRate = channel.liveFloorCpm === null || channel.liveFloorCpm === undefined ? undefined : channel.liveFloorCpm / (channel.medium === 'ott' ? 1000 : 1);
      const cardRate = liveRate ?? card?.ratePer10Sec ?? card?.ratePerImpression;
      if (cardRate === undefined) {
        pricing.unpriced.push({ channelId: channel.id, timeBand });
        continue;
      }

      const deal = brief.rateInstruction.type === 'same_as_last_year'
        ? mock.lastYearDeals.find((d) => d.agency === brief.agency && d.client === brief.client && d.channelId === channel.id && d.timeBand === timeBand)
        : undefined;
      const lastYearRate = deal?.ratePaid ?? null;
      const limitPct = limitFor(channel.id, channel.genre);
      const hasConflict = lastYearRate !== null && lastYearRate !== cardRate;
      const recommendation = hasConflict ? recommend(brief, cardRate, lastYearRate, limitPct, channel.medium) : null;
      const decision = decisions[rateKey(channel.id, timeBand)];
      const applied: RateDecision = decision ?? recommendation ?? { choice: 'rate_card' };
      const chosenRate = rateFor(applied, cardRate, lastYearRate, limitPct, channel.medium);
      const rateSource: RateChoice = applied.choice === 'last_year' && lastYearRate === null ? 'rate_card' : applied.choice;
      const discount = discountPct(cardRate, chosenRate);
      const discountIfLastYearPct = lastYearRate === null ? null : discountPct(cardRate, lastYearRate);

      const option: PriceOption = {
        channelId: channel.id, channelName: channel.name, genre: channel.genre, medium: channel.medium, timeBand,
        rateUnit: channel.medium === 'ott' ? 'per_impression' : 'per_10_sec',
        cardRate, lastYearRate, chosenRate, rateSource,
        hasConflict,
        limitPct, discountPct: discount, breach: discount > limitPct,
        discountIfLastYearPct, breachIfLastYear: discountIfLastYearPct !== null && discountIfLastYearPct > limitPct,
        freeUnits: channel.medium === 'ott' ? rows.reduce((sum, row) => sum + (row.impressionsAvailable ?? 0), 0) : rows.length,
        reachThousands,
        recommendation, decided: Boolean(decision),
      };
      pricing.options.push(option);
    }
  }
  return pricing;
}
