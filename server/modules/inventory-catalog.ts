import ExcelJS from 'exceljs';
import type { Channel } from '../types';
import { mock } from '../data';

export type Platform = 'Web' | 'App' | 'CTV' | 'Mobile OTT' | 'TV';
export type ListingStatus = 'Blocked' | 'Check first' | 'Ready';
export interface AudienceProfile { state: string; gender: string; age_band: string; income_band: string; share_pct: number; period: string; source: string; date: string }
export interface Listing {
  id: string; source_row_id?: string | null; site_or_app: string; platform: Platform; environment: string; media_type: 'Display' | 'Video' | 'TV';
  reach_m: number | null; floor_cpm_inr: number | null; language: string; category: string | null; seller: string | null;
  deal_id: string | null; source_url: string | null; last_verified: string | null; source_platform: string;
  status: ListingStatus; reasons: string[]; next_step: string; sample: boolean; confirmed_by?: string | null; confirmed_at?: string | null;
  audience?: AudienceProfile[]; tv?: { genre: string; date: string; time_band: string; break: string; seconds_available: number; booked_advertiser: string; booked_category: string };
  seller_lines?: string[]; seller_check_status?: 'checked' | 'not checked'; seller_checked_at?: string | null;
  blocked_reason?: string | null; blocked_by?: string | null; blocked_at?: string | null;
}
export interface UploadProblem { row: number | null; field: string; message: string }
export interface UploadReview { rows: Listing[]; problems: UploadProblem[]; sheets: string[] }
export interface ListingHistory { id: string; listing_id: string; old_value: unknown; new_value: unknown; who: string; at: string; why: string }
export interface InventoryAlias { id: string; canonical_name: string; alias: string; platform?: string | null }
export interface InventorySettings { reachMaxM: number; displayCpmMin: number; displayCpmMax: number; videoCpmMin: number; videoCpmMax: number; approvedSites?: string[] }
const required: Record<string, string[]> = {
  Digital: ['row_id', 'site_or_app', 'platform', 'environment', 'media_type', 'reach_m', 'floor_cpm_inr', 'language'],
  TV: ['channel', 'genre', 'date', 'time_band', 'break', 'seconds_available', 'booked_advertiser', 'booked_category'],
};
const optional = ['category', 'seller', 'deal_id', 'source_url', 'last_verified'];
const platforms = new Set(['Web', 'App', 'CTV', 'Mobile OTT']);
const environments: Record<string, string[]> = { Web: ['Web', 'mWeb'], App: ['App'], CTV: ['CTV'], 'Mobile OTT': ['App, OTT'] };
const approvedSites = ['jiostar', 'hotstar', 'streamnest', 'aangan tv', 'kahani plus', 'mog ra marathi', 'kaveri tamil', 'khel arena', 'stadium 9', 'facebook', 'instagram', 'whatsapp'];
const newsSites = ['timesofindia', 'ndtv', 'thehindu', 'indianexpress', 'aajtak', 'news18'];
const languages = ['English', 'Hindi', 'Marathi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Gujarati', 'Punjabi', 'Odia', 'Assamese', 'Urdu'];
export const DEFAULT_INVENTORY_SETTINGS: InventorySettings = { reachMaxM: 300, displayCpmMin: 40, displayCpmMax: 120, videoCpmMin: 150, videoCpmMax: 500, approvedSites };
const clean = (v: unknown) => String(v ?? '').trim();
const norm = (v: string) => v.toLocaleLowerCase('en-IN').replace(/https?:\/\//, '').replace(/^www\./, '').replace(/[^a-z0-9]/g, '');
const asNumber = (v: unknown) => (v === null || v === undefined || clean(v) === '' ? null : Number(v));
const base = (r: Partial<Listing>): Listing => ({ id: r.id ?? crypto.randomUUID(), source_row_id: r.source_row_id ?? null, site_or_app: r.site_or_app ?? '', platform: r.platform ?? 'Web', environment: r.environment ?? 'Web', media_type: r.media_type ?? 'Display', reach_m: r.reach_m ?? null, floor_cpm_inr: r.floor_cpm_inr ?? null, language: r.language ?? '', category: r.category ?? null, seller: r.seller ?? null, deal_id: r.deal_id ?? null, source_url: r.source_url ?? null, last_verified: r.last_verified ?? null, source_platform: r.source_platform ?? 'Manual', status: r.status ?? 'Check first', reasons: r.reasons ?? [], next_step: r.next_step ?? '', sample: r.sample ?? false, confirmed_by: r.confirmed_by ?? null, confirmed_at: r.confirmed_at ?? null, audience: r.audience, tv: r.tv, seller_lines: r.seller_lines, seller_check_status: r.seller_check_status, seller_checked_at: r.seller_checked_at, blocked_reason: r.blocked_reason ?? null, blocked_by: r.blocked_by ?? null, blocked_at: r.blocked_at ?? null });

export function checkListings(input: Listing[], approved = approvedSites, settings: InventorySettings = DEFAULT_INVENTORY_SETTINGS, aliases: InventoryAlias[] = []): Listing[] {
  const canonical = (name: string, platform: string) => {
    const matching = aliases.find((a) => norm(a.alias) === norm(name) && (!a.platform || a.platform === platform));
    return norm(matching?.canonical_name ?? name);
  };
  const groups = new Map<string, Listing[]>();
  for (const row of input) { const key = `${canonical(row.site_or_app, row.platform)}:${row.platform}`; groups.set(key, [...(groups.get(key) ?? []), row]); }
  const seenIds = new Set<string>();
  return input.map((raw) => {
    const row = base(raw); const errors: string[] = []; const warnings: string[] = [];
    if (row.sample) return row;
    const add = (m: string) => errors.push(m); const warn = (m: string) => warnings.push(m);
    if (row.blocked_reason) add(`Blocked by ${row.blocked_by || 'planner'}: ${row.blocked_reason}`);
    if (row.platform !== 'TV' && row.source_platform !== 'Manual' && !row.source_row_id) add('Missing row_id.');
    if (row.platform === 'TV') {
      if (!row.site_or_app) add('Missing channel name.');
      if (!row.tv?.genre) add('Missing genre.');
      if (!row.tv?.date) add('Missing date.');
      if (!row.tv?.time_band) add('Missing time_band.');
      if (!row.tv?.break) add('Missing break.');
      if (!row.tv || !Number.isFinite(row.tv.seconds_available)) add('seconds_available must be numeric.');
      else if (row.tv.seconds_available <= 0) add('seconds_available must be greater than zero.');
      if (!row.confirmed_by) warn('A person has not confirmed this row.');
      if (row.source_platform === 'Manual') warn('Source platform is not verified.');
      const status: ListingStatus = errors.length ? 'Blocked' : warnings.length || !row.last_verified ? 'Check first' : 'Ready';
      return { ...row, status, reasons: [...errors, ...warnings, ...(!row.last_verified ? ['Source date is missing.'] : [])], next_step: errors.length ? 'Fix the blocked fields and rerun checks.' : 'Confirm TV source, availability, and source date.' };
    }
    if (!row.site_or_app) add('Missing site or app name.');
    if (!row.platform) add('Missing platform.'); else if (!platforms.has(row.platform)) add(`Unknown platform “${row.platform}”.`);
    if (!row.environment) add('Missing environment.'); else if (!(environments[row.platform] ?? []).includes(row.environment)) add(`Platform and environment mismatch: ${row.platform} does not allow ${row.environment}.`);
    if (!row.media_type) add('Missing media type.'); else if (!['Display', 'Video', 'TV'].includes(row.media_type)) add(`Unexpected media type “${row.media_type}”.`);
    for (const [field, value] of [['reach_m', row.reach_m], ['floor_cpm_inr', row.floor_cpm_inr]] as const) {
      if (value === null || !Number.isFinite(value)) add(`${field} must be numeric.`); else if (value <= 0) add(`${field} must be greater than zero.`);
    }
    if (!row.language) add('Missing language.');
    if (/\s{2,}/.test(`${raw.site_or_app ?? ''} ${raw.language ?? ''} ${raw.environment ?? ''}`)) warn('Contains extra or double spaces.');
    const rowId = `${row.source_platform}:${row.source_row_id || row.id}`;
    if (seenIds.has(rowId)) add(`Duplicate row_id “${rowId}”.`); seenIds.add(rowId);
    const listingKey = `${canonical(row.site_or_app, row.platform)}:${row.platform}`;
    const priorSameSource = input.some((r) => r !== raw && canonical(r.site_or_app,r.platform) === canonical(row.site_or_app,row.platform) && r.platform === row.platform && r.source_platform === row.source_platform);
    if (priorSameSource) add('Duplicate listing from the same source and platform.');
    const sourceGroup = groups.get(listingKey) ?? [];
    const differentSources = [...new Set(sourceGroup.map((r) => r.source_platform))].length > 1;
    const disagreement = differentSources && new Set(sourceGroup.map((r) => JSON.stringify([r.reach_m,r.floor_cpm_inr,r.language,r.category]))).size > 1;
    if (disagreement) warn(`Sources disagree: ${sourceGroup.map((r) => `${r.source_platform}: reach ${r.reach_m} M; floor ₹${r.floor_cpm_inr} CPM; language ${r.language || 'missing'}; category ${r.category || 'missing'}${r.tv ? `; TV slot ${r.tv.date} ${r.tv.time_band} ${r.tv.break} (${r.tv.seconds_available} sec)` : ''}`).join(' | ')}. Choose a value explicitly.`);
    if (row.reach_m !== null && row.reach_m > settings.reachMaxM) warn(`Reach is above the ${settings.reachMaxM} M starting range.`);
    const cpmRange = row.media_type === 'Video' ? [settings.videoCpmMin, settings.videoCpmMax] : [settings.displayCpmMin, settings.displayCpmMax];
    if (row.floor_cpm_inr !== null && (row.floor_cpm_inr < cpmRange[0] || row.floor_cpm_inr > cpmRange[1])) warn(`${row.media_type} CPM is outside ₹${cpmRange[0]}–₹${cpmRange[1]}.`);
    if (row.language) {
      const parts = row.language.split(',').map((p) => p.trim());
      if (/[;/|]/.test(row.language)) warn('Separate languages with commas only.');
      if (/\s{2,}/.test(row.language)) warn('Language contains extra or double spaces.');
      if (parts.some((p) => !p)) warn('Language list is malformed.');
      if (parts.includes('Multilingual') && parts.length === 1) warn('“Multilingual” needs an explicit language list.');
      const unknown = parts.filter((p) => p && !languages.includes(p));
      if (unknown.length) warn(`Unknown or misspelt language: ${unknown.join(', ')}.`);
      if (parts.length > 1 && new Set(parts).size !== parts.length) warn('Language list contains duplicates.');
      const positions = parts.map((part) => languages.indexOf(part)).filter((n) => n >= 0);
      if (positions.some((value, i) => i > 0 && positions[i - 1] > value)) warn('Language order differs from the approved language order.');
    }
    if (row.platform === 'Web' && /\.(app|apk)$/i.test(row.site_or_app)) warn('Listing name looks like an app but platform is Web.');
    if (row.platform === 'App' && /\.(com|in|net|org)(\/|$)/i.test(row.site_or_app)) warn('Listing name looks like a website but platform is App.');
    const normalizedName = canonical(row.site_or_app, row.platform);
    const approvedList = settings.approvedSites ?? approved;
    if (approvedList.length && !approvedList.some((site) => normalizedName.includes(norm(site)) || norm(site).includes(normalizedName))) warn('Name is not on the approved site list.');
    const isNews = newsSites.some((site) => normalizedName.includes(norm(site)));
    if (isNews && (row.category ?? '').toLowerCase() !== 'news') warn('News site is missing a News category tag.');
    if ((row.category ?? '').toLowerCase() === 'news' && !isNews) warn('Non-news site is tagged as News; verify before using a news search.');
    if (['kids', 'children', 'cartoon', 'gaming'].some((word) => `${row.category ?? ''} ${row.site_or_app}`.toLowerCase().includes(word))) warn('Audience may include minors; confirm age suitability.');
    if (/news/i.test(row.category ?? '') && ['App', 'Mobile OTT'].includes(row.platform)) warn('News app is tagged as OTT or an OTT app.');
    if (/facebook|instagram|meta/i.test(row.site_or_app) && row.platform === 'Web') warn('Meta property is listed as a web deal; verify the actual placement.');
    if (row.platform === 'CTV') warn('Prove ad availability in India before use.');
    if (!row.source_platform || row.source_platform === 'Manual') warn('Source platform is not verified.');
    if (!row.last_verified) warn('Source date is missing.');
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(row.last_verified) || Number.isNaN(Date.parse(`${row.last_verified}T00:00:00Z`))) warn('Source date is malformed; use YYYY-MM-DD.');
    if (row.seller_check_status !== 'checked') warn('Seller ads.txt/app-ads.txt was not checked.');
    if (!row.confirmed_by) warn('A person has not confirmed this row.');
    const status: ListingStatus = errors.length ? 'Blocked' : warnings.length ? 'Check first' : 'Ready';
    return { ...row, status, reasons: [...errors, ...warnings], next_step: errors.length ? 'Fix the blocked fields, then rerun checks.' : warnings.length ? 'Review each warning and add evidence or confirm it.' : 'Inventory is verified and can be used in plans.' };
  });
}

export function sampleListings(): Listing[] {
  const tv: Listing[] = mock.channels.filter((c: Channel) => c.medium === 'linear').map((c: Channel) => base({ id: `sample-${c.id}`, site_or_app: c.name, platform: 'TV', environment: 'TV', media_type: 'TV', reach_m: null, floor_cpm_inr: null, language: 'Hindi', category: c.genre, seller: 'Sample seller', source_platform: 'Sample data', last_verified: null, sample: true }));
  const digital: Listing[] = [
    base({ id: 'sample-streamnest', site_or_app: 'StreamNest (own app)', platform: 'Mobile OTT', environment: 'App, OTT', media_type: 'Video', reach_m: 18, floor_cpm_inr: 180, language: 'Hindi, English', category: 'Entertainment', source_platform: 'Sample data', sample: true }),
    base({ id: 'sample-jio-ott', site_or_app: 'JioHotstar', platform: 'Mobile OTT', environment: 'App, OTT', media_type: 'Video', reach_m: 150, floor_cpm_inr: 218, language: 'Hindi, English', category: 'Entertainment', source_platform: 'Sample data', sample: true }),
    base({ id: 'sample-jio-ctv', site_or_app: 'JioHotstar', platform: 'CTV', environment: 'CTV', media_type: 'Video', reach_m: 50, floor_cpm_inr: 260, language: 'Hindi, English', category: 'Entertainment', source_platform: 'Sample data', sample: true }),
    base({ id: 'sample-meta', site_or_app: 'facebook.com', platform: 'Web', environment: 'Web', media_type: 'Display', reach_m: 200, floor_cpm_inr: 80, language: 'English', category: 'Social', source_platform: 'Sample data', sample: true }),
    base({ id: 'sample-whatsapp', site_or_app: 'whatsapp.com', platform: 'Web', environment: 'Web', media_type: 'Display', reach_m: 100, floor_cpm_inr: 150, language: 'English', category: 'Social', source_platform: 'Sample data', sample: true }),
  ];
  return [...tv, ...digital].map((r) => ({ ...r, status: 'Check first', reasons: ['Sample data; replace or verify before planning.'], next_step: 'Upload verified inventory or confirm this sample row.', sample: true }));
}

export async function inspectWorkbook(buffer: Buffer, source: string, settings: InventorySettings = DEFAULT_INVENTORY_SETTINGS, aliases: InventoryAlias[] = []): Promise<UploadReview> {
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const names = workbook.worksheets.map((w) => w.name); const problems: UploadProblem[] = [];
  for (const [sheet, columns] of Object.entries(required)) {
    const ws = workbook.getWorksheet(sheet);
    if (!ws) { problems.push({ row: null, field: sheet, message: `Missing required sheet “${sheet}”.` }); continue; }
    const headers = (ws.getRow(1).values as unknown[]).slice(1);
    const normalized = headers.map((v) => clean(v));
    for (const col of columns) if (!normalized.includes(col)) problems.push({ row: 1, field: sheet, message: `Sheet “${sheet}” is missing required column “${col}”.` });
  }
  const audienceColumns = ['site_or_app', 'state', 'gender', 'age_band', 'income_band', 'share_pct', 'period', 'source', 'date'];
  const audienceSheet = workbook.getWorksheet('Audience');
  if (audienceSheet) {
    const audienceHeader = (audienceSheet.getRow(1).values as unknown[]).slice(1).map(clean);
    for (const col of audienceColumns) if (!audienceHeader.includes(col)) problems.push({ row: 1, field: 'Audience', message: `Sheet “Audience” is missing required column “${col}”.` });
  }
  if (problems.length) return { rows: [], problems, sheets: names };
  const ws = workbook.getWorksheet('Digital')!; const headers = (ws.getRow(1).values as unknown[]).slice(1).map(clean); const rows: Listing[] = [];
  ws.eachRow((excelRow, rowNum) => {
    if (rowNum === 1) return;
    const values = headers.map((_, i) => excelRow.getCell(i + 1).value); const rec = Object.fromEntries(headers.map((h, i) => [h, values[i]])) as Record<string, unknown>;
    const row = base({ id: crypto.randomUUID(), source_row_id: clean(rec.row_id), site_or_app: clean(rec.site_or_app), platform: clean(rec.platform) as Platform, environment: clean(rec.environment), media_type: clean(rec.media_type) as Listing['media_type'], reach_m: asNumber(rec.reach_m), floor_cpm_inr: asNumber(rec.floor_cpm_inr), language: clean(rec.language), category: clean(rec.category) || null, seller: clean(rec.seller) || null, deal_id: clean(rec.deal_id) || null, source_url: clean(rec.source_url) || null, last_verified: clean(rec.last_verified) || null, source_platform: source });
    rows.push(row);
  });
  const tvSheet = workbook.getWorksheet('TV')!; const tvHeaders = (tvSheet.getRow(1).values as unknown[]).slice(1).map(clean); const tvRows: Listing[] = [];
  tvSheet.eachRow((excelRow, rowNum) => {
    if (rowNum === 1) return;
    const record = Object.fromEntries(tvHeaders.map((h, i) => [h, excelRow.getCell(i + 1).value])) as Record<string, unknown>;
    tvRows.push(base({ id: `tv-${rowNum}-${norm(clean(record.channel))}`, site_or_app: clean(record.channel), platform: 'TV', environment: 'TV', media_type: 'TV', reach_m: null, floor_cpm_inr: null, language: '', category: clean(record.genre) || null, source_platform: source, last_verified: null, tv: { genre: clean(record.genre), date: clean(record.date), time_band: clean(record.time_band), break: clean(record.break), seconds_available: asNumber(record.seconds_available) ?? Number.NaN, booked_advertiser: clean(record.booked_advertiser), booked_category: clean(record.booked_category) } }));
  });
  const audienceRows: { site: string; profile: AudienceProfile; row: number }[] = [];
  if (audienceSheet) {
    const audienceHeaders = (audienceSheet.getRow(1).values as unknown[]).slice(1).map(clean);
    audienceSheet.eachRow((excelRow, rowNum) => {
      if (rowNum === 1) return;
      const rec = Object.fromEntries(audienceHeaders.map((h, i) => [h, excelRow.getCell(i + 1).value])) as Record<string, unknown>;
      const site = clean(rec.site_or_app); const share = asNumber(rec.share_pct);
      const profile: AudienceProfile = { state: clean(rec.state), gender: clean(rec.gender), age_band: clean(rec.age_band), income_band: clean(rec.income_band), share_pct: share ?? Number.NaN, period: clean(rec.period), source: clean(rec.source), date: clean(rec.date) };
      audienceRows.push({ site, profile, row: rowNum });
      for (const [field, value] of Object.entries(profile)) if (field !== 'share_pct' && !clean(value)) problems.push({ row: rowNum, field, message: `Audience sheet row ${rowNum}: missing ${field}.` });
      if (share === null || !Number.isFinite(share)) problems.push({ row: rowNum, field: 'share_pct', message: `Audience sheet row ${rowNum}: share_pct must be numeric.` });
      else if (share <= 0 || share > 100) problems.push({ row: rowNum, field: 'share_pct', message: `Audience sheet row ${rowNum}: share_pct must be above zero and at most 100.` });
      if (profile.income_band && !/month/i.test(profile.period)) problems.push({ row: rowNum, field: 'period', message: `Audience sheet row ${rowNum}: income period does not say whether it is monthly.` });
    });
    const groups = new Map<string, typeof audienceRows>();
    for (const item of audienceRows) { const key = `${norm(item.site)}:${item.profile.state}:${item.profile.period}:${item.profile.source}:${item.profile.date}`; groups.set(key, [...(groups.get(key) ?? []), item]); }
    for (const group of groups.values()) for (const field of ['gender', 'age_band', 'income_band'] as const) {
      const sums = new Map<string, number>();
      for (const item of group) sums.set(item.profile[field], (sums.get(item.profile[field]) ?? 0) + (Number.isFinite(item.profile.share_pct) ? item.profile.share_pct : 0));
      const total = [...sums.values()].reduce((sum, value) => sum + value, 0);
      if (Math.abs(total - 100) > 0.01) problems.push({ row: null, field, message: `${group[0].site} ${group[0].profile.state}: ${field} audience shares total ${total}%, expected 100%.` });
    }
    for (const row of rows) row.audience = audienceRows.filter((a) => norm(a.site) === norm(row.site_or_app)).map((a) => a.profile);
  }
  const checked = checkListings([...rows, ...tvRows], approvedSites, settings, aliases);
  checked.forEach((row, i) => row.reasons.forEach((message) => problems.push({ row: i + 2, field: '', message: `${row.site_or_app || `Row ${i + 2}`}: ${message}` })));
  return { rows: checked, problems, sheets: names };
}

export const inventoryTemplateColumns = { Digital: [...required.Digital, ...optional], TV: required.TV, Audience: ['site_or_app', 'state', 'gender', 'age_band', 'income_band', 'share_pct', 'period', 'source', 'date'] };
