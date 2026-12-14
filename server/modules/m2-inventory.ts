// M2: BriefRecord -> InventoryRecord. Same steps for linear and OTT. Everything stays unverified.
import { mock } from '../data';
import type { BriefRecord, EligibleChannel, InventoryRecord, InventoryRow } from '../types';
import { getInventoryConfig, getListings } from '../inventory-store';
import type { Listing } from './inventory-catalog';

const normalize = (category: string) => category.toLowerCase().replace(/s$/, '');
const normalizedName = (value: string) => value.toLowerCase().replace(/https?:\/\//, '').replace(/^www\./, '').replace(/[^a-z0-9]/g, '');

// Use the same catalogue on the inventory screen and through planning. When no
// real listings exist, the labelled sample catalogue is paired with sample TV slots.
export async function checkLiveInventory(brief: BriefRecord): Promise<InventoryRecord> {
  const config = await getInventoryConfig();
  const stored = await getListings(config);
  const realListings = stored.filter((row) => !row.sample);
  const sampleData = realListings.length === 0;
  const listings = sampleData ? stored.filter((row) => row.sample) : realListings;
  const aliases = config.aliases;
  const canonicalName = (name: string, platform: string) => normalizedName(aliases.find((a) => normalizedName(a.alias) === normalizedName(name) && (!a.platform || a.platform === platform))?.canonical_name ?? name);
  const byKey = new Map<string, Listing[]>();
  for (const row of listings) {
    if (row.status === 'Blocked') continue;
    const key = `${canonicalName(row.site_or_app, row.platform)}:${row.platform}`;
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }
  const eligibleChannels: EligibleChannel[] = []; const excludedChannels: InventoryRecord['excludedChannels'] = [];
  const free: InventoryRow[] = []; const blocked: InventoryRecord['blocked'] = [];
  const genres = new Set(brief.genres.map((g) => g.genre));
  for (const [key, sources] of byKey) {
    const sourceValues = new Set(sources.map((r) => JSON.stringify([r.reach_m, r.floor_cpm_inr, r.language, r.category, r.tv])));
    if (sourceValues.size > 1) {
      excludedChannels.push({ channelId: sources[0].id, name: sources[0].site_or_app, reason: `Sources disagree for ${sources.map((r) => r.source_platform).join(' and ')}; resolve values before planning` });
      continue;
    }
    const row = [...sources].sort((a, b) => a.source_platform.localeCompare(b.source_platform))[0];
    const medium = row.platform === 'TV' ? 'linear' : 'ott';
    const genre = row.platform === 'TV' ? row.tv?.genre || row.category || 'General' : 'OTT';
    if (!genres.has(genre)) { excludedChannels.push({ channelId: row.id, name: row.site_or_app, reason: `Not requested in this brief (${genre})` }); continue; }
    const legacy = mock.channels.find((c) => normalizedName(c.name) === normalizedName(row.site_or_app));
    const id = legacy?.id ?? key;
    const audience = row.audience ?? [];
    const audienceText = brief.audience?.toLowerCase() ?? '';
    const wantedGender = /women|woman|female/.test(audienceText) ? 'women' : /men|male/.test(audienceText) ? 'men' : '';
    const wantedAge = audienceText.match(/\b\d{1,2}\s*[-–]\s*\d{1,2}\b/)?.[0].replace(/\s/g, '').replace('-', '–');
    const inRegion = audience.filter((a) => !brief.regions.states.length || brief.regions.states.includes(a.state));
    const demographicDataComplete = (!wantedGender || inRegion.some((a) => /women|female|men|male/i.test(a.gender))) && (!wantedAge || inRegion.some((a) => /\d/.test(a.age_band)));
    const targeted = inRegion.filter((a) => (!wantedGender || a.gender.toLowerCase().includes(wantedGender === 'women' ? 'women' : 'men') || a.gender.toLowerCase() === (wantedGender === 'women' ? 'female' : 'male')) && (!wantedAge || a.age_band.replace(/\s/g, '').replace('-', '–') === wantedAge));
    const audienceVerified = (!brief.regions.states.length || brief.regions.states.every((state) => audience.some((a) => a.state === state))) && demographicDataComplete && (!wantedGender || !wantedAge || targeted.length > 0);
    const regions = [...new Set(audience.map((a) => a.state).filter(Boolean))];
    const reachThousands = audienceVerified && targeted.length
      ? (row.reach_m ?? 0) * 1000 * targeted.reduce((sum, a) => sum + a.share_pct, 0) / 100
      : row.reach_m !== null ? row.reach_m * 1000 : 0;
    const sourceStatus = sources.some((s) => s.status === 'Check first') ? 'Check first' : row.status;
    const catalogReasons = [...sources.flatMap((s) => s.reasons)];
    if (!audienceVerified) catalogReasons.push('Target audience cannot be confirmed from the supplied audience data; reach is not audience-filtered.');
    const channel = { id, name: row.site_or_app, genre, medium: medium as 'linear' | 'ott', regions: regions.length ? regions : legacy?.regions ?? [], liveFloorCpm: row.floor_cpm_inr, liveReachThousands: reachThousands, catalogStatus: sourceStatus === 'Ready' && audienceVerified ? 'Ready' as const : 'Check first' as const, catalogReasons };
    eligibleChannels.push({ channel, reachThousands });
    if (row.platform === 'TV' && row.tv) {
      if (brief.startDate && brief.endDate && (row.tv.date < brief.startDate || row.tv.date > brief.endDate)) continue;
      const inventoryRow: InventoryRow = { id: row.id, channelId: id, date: row.tv.date, timeBand: /peak/i.test(row.tv.time_band) ? 'peak' : 'slow', break: row.tv.break, secondsAvailable: row.tv.seconds_available, booked: row.tv.booked_advertiser ? [{ advertiser: row.tv.booked_advertiser, category: row.tv.booked_category }] : [], verified: 'no' };
      const rival = brief.separationRule.blockedCategory && row.tv.booked_category.toLowerCase() === brief.separationRule.blockedCategory.toLowerCase();
      if (rival) blocked.push({ row: inventoryRow, advertiser: row.tv.booked_advertiser, category: row.tv.booked_category }); else free.push(inventoryRow);
    } else if (row.platform === 'TV' && sampleData && legacy) {
      const minLength = Math.min(...brief.adLengths.map((length) => length.seconds));
      const blockedCategory = brief.separationRule.blockedCategory && normalize(brief.separationRule.blockedCategory);
      for (const slot of mock.inventory.filter((item) => item.channelId === legacy.id && item.date >= (brief.startDate ?? item.date) && item.date <= (brief.endDate ?? item.date))) {
        if ((slot.secondsAvailable ?? 0) < minLength) continue;
        const rival = blockedCategory ? slot.booked.find((booked) => normalize(booked.category) === blockedCategory) : undefined;
        if (rival) blocked.push({ row: slot, advertiser: rival.advertiser, category: rival.category });
        else free.push(slot);
      }
    } else if (row.platform !== 'TV') {
      const inventoryRow: InventoryRow = { id: row.id, channelId: id, date: brief.startDate ?? new Date().toISOString().slice(0, 10), timeBand: 'peak', break: 'Monthly reach', impressionsAvailable: Math.round((row.reach_m ?? 0) * 1_000_000), booked: [], verified: 'no' };
      free.push(inventoryRow);
    }
  }
  return { free, blocked, eligibleChannels, excludedChannels, verified: 'no', sampleData };
}

// The Inventory screen's rows: every break the check looked at, clear or blocked.
export function inventoryRows(brief: BriefRecord, inventory: InventoryRecord) {
  const view = (row: InventoryRow, blockedCategory: string | null) => {
    const channel = inventory.eligibleChannels.find((e) => e.channel.id === row.channelId)!.channel;
    return {
      id: row.id, channelName: channel.name, medium: channel.medium, date: row.date, timeBand: row.timeBand, break: row.break,
      available: row.impressionsAvailable ?? row.secondsAvailable ?? 0, blockedCategory,
    };
  };
  const rows = [...inventory.free.map((row) => view(row, null)), ...inventory.blocked.map((b) => view(b.row, b.category))];
  return {
    rows: rows.sort((a, b) => a.channelName.localeCompare(b.channelName) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    excludedChannels: inventory.excludedChannels,
    sampleData: inventory.sampleData ?? false,
  };
}
