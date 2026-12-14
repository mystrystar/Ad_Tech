import { checkListings, DEFAULT_INVENTORY_SETTINGS, sampleListings, type InventoryAlias, type InventorySettings, type Listing, type ListingHistory } from './modules/inventory-catalog';
import { supabaseConfig, supabaseRequest } from './supabase-admin';
import { checkSellerFiles } from './modules/seller-files';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const request = supabaseRequest;
export const hasInventoryDatabase = () => Boolean(supabaseConfig().url && supabaseConfig().key);
const usesLocalStorage = () => !hasInventoryDatabase() && process.env.NETLIFY !== 'true';
const localDir = process.env.PLANNER_COPILOT_DATA_DIR || join(process.cwd(), '.planner-copilot');
const localFile = join(localDir, 'inventory.json');
const defaults = { listings: sampleListings(), history: [] as ListingHistory[], aliases: [] as InventoryAlias[], settings: DEFAULT_INVENTORY_SETTINGS };
let persisted: typeof defaults = defaults;
if (usesLocalStorage() && existsSync(localFile)) {
  try { persisted = { ...defaults, ...JSON.parse(readFileSync(localFile, 'utf8')) }; } catch { /* Keep clean sample defaults if local state is unreadable. */ }
}
let localListings = persisted.listings;
let localHistory = persisted.history;
let localAliases = persisted.aliases;
let localSettings = persisted.settings;
function saveLocalState() {
  if (!usesLocalStorage()) return;
  mkdirSync(localDir, { recursive: true });
  writeFileSync(localFile, JSON.stringify({ listings: localListings, history: localHistory, aliases: localAliases, settings: localSettings }, null, 2));
}
export async function getInventoryConfig() {
  if (!hasInventoryDatabase()) return { settings: localSettings, aliases: localAliases };
  const [settingsRows, aliases] = await Promise.all([
    request<{ value: InventorySettings }[]>('inventory_settings?key=eq.ranges&select=value'),
    request<InventoryAlias[]>('inventory_aliases?select=*'),
  ]);
  return { settings: settingsRows[0]?.value ?? DEFAULT_INVENTORY_SETTINGS, aliases };
}
async function rerunStoredChecks(before: Listing[], actor: string, why: string) {
  const rows = await getListings();
  if (!hasInventoryDatabase()) localListings = rows;
  else if (rows.some((r) => !r.sample)) await request('inventory_listings?on_conflict=id', { method: 'POST', body: JSON.stringify(rows.filter((r) => !r.sample)) });
  const afterById = new Map(rows.map((r) => [r.id, r]));
  const changed = before.filter((old) => { const next = afterById.get(old.id); return next && (old.status !== next.status || JSON.stringify(old.reasons) !== JSON.stringify(next.reasons)); });
  await writeHistory(changed.map((old) => ({ listing_id: old.id, old_value: old, new_value: afterById.get(old.id)!, who: actor, why })));
  saveLocalState();
  return rows;
}
export async function saveInventorySettings(settings: InventorySettings, actor: string) {
  const before = await getListings();
  localSettings = settings;
  if (hasInventoryDatabase()) await request('inventory_settings?on_conflict=key', { method: 'POST', body: JSON.stringify({ key: 'ranges', value: settings }) });
  await rerunStoredChecks(before, actor, 'Inventory check range settings changed');
  return settings;
}
export async function saveInventoryAlias(alias: Omit<InventoryAlias, 'id'>, actor: string) {
  const before = await getListings();
  const value = { ...alias, id: crypto.randomUUID() };
  if (!hasInventoryDatabase()) localAliases = [...localAliases.filter((a) => a.alias !== alias.alias), value];
  else await request('inventory_aliases?on_conflict=alias', { method: 'POST', body: JSON.stringify(value) });
  await rerunStoredChecks(before, actor, 'Inventory alias list changed');
  saveLocalState();
  return (await getInventoryConfig()).aliases;
}
export async function deleteInventoryAlias(id: string, actor: string) {
  const before = await getListings();
  if (!hasInventoryDatabase()) localAliases = localAliases.filter((a) => a.id !== id);
  else await request(`inventory_aliases?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
  await rerunStoredChecks(before, actor, 'Inventory alias removed');
  saveLocalState();
  return (await getInventoryConfig()).aliases;
}

export async function getListings(config?: { settings: InventorySettings; aliases: InventoryAlias[] }): Promise<Listing[]> {
  const { settings, aliases } = config ?? await getInventoryConfig();
  if (!hasInventoryDatabase()) return checkListings(localListings, undefined, settings, aliases);
  const rows = await request<Listing[]>('inventory_listings?select=*&order=site_or_app.asc');
  return checkListings(rows.length ? rows : sampleListings(), undefined, settings, aliases);
}
export async function replaceListings(rows: Listing[], actor: string, reason: string): Promise<Listing[]> {
  const old = (await getListings()).filter((r) => !r.sample);
  const { settings, aliases } = await getInventoryConfig(); const checked = checkListings(await checkSellerFiles(rows), undefined, settings, aliases);
  if (!hasInventoryDatabase()) {
    localListings = checked.map((r) => ({ ...r, sample: false }));
    await writeHistory([
      ...old.map((r) => ({ listing_id: r.id, old_value: r, new_value: null, who: actor, why: reason })),
      ...localListings.map((r) => ({ listing_id: r.id, old_value: null, new_value: r, who: actor, why: reason })),
    ]);
    saveLocalState();
    return localListings;
  }
  const saved = await request<Listing[]>('rpc/replace_inventory', { method: 'POST', body: JSON.stringify({ p_rows: checked.map((r) => ({ ...r, sample: false })) }) });
  await writeHistory([...old.map((r) => ({ listing_id: r.id, old_value: r, new_value: null, who: actor, why: reason })), ...saved.map((r) => ({ listing_id: r.id, old_value: null, new_value: r, who: actor, why: reason }))]);
  return checkListings(saved);
}
export async function addListings(rows: Listing[], actor: string, reason = 'Added from reviewed upload'): Promise<Listing[]> {
  const current = await getListings(); const { settings, aliases } = await getInventoryConfig(); const checked = checkListings([...current.filter((r) => !r.sample), ...await checkSellerFiles(rows)], undefined, settings, aliases);
  const additions = checked.slice(current.filter((r) => !r.sample).length).map((r) => ({ ...r, sample: false }));
  if (!hasInventoryDatabase()) localListings = checked.map((r) => ({ ...r, sample: false }));
  if (!hasInventoryDatabase()) saveLocalState();
  else await request('inventory_listings?on_conflict=id', { method: 'POST', body: JSON.stringify(checked.map((r) => ({ ...r, sample: false }))) });
  const refreshed = new Map(checked.map((r) => [r.id, r]));
  await writeHistory([
    ...additions.map((r) => ({ listing_id: r.id, old_value: null, new_value: r, who: actor, why: reason })),
    ...current.filter((old) => { const next = refreshed.get(old.id); return next && (old.status !== next.status || JSON.stringify(old.reasons) !== JSON.stringify(next.reasons)); })
      .map((old) => ({ listing_id: old.id, old_value: old, new_value: refreshed.get(old.id), who: actor, why: `${reason}; source comparison rerun` })),
  ]);
  return getListings();
}
export async function updateListing(id: string, changes: Partial<Listing>, actor: string, why: string): Promise<Listing[]> {
  const current = await getListings(); const before = current.find((r) => r.id === id);
  if (!before) throw new Error('Inventory row was not found.');
  for (const field of ['reach_m', 'floor_cpm_inr'] as const) {
    const value = changes[field] as unknown;
    if (typeof value === 'string') changes[field] = value.trim() === '' ? null : Number(value);
  }
  if (changes.last_verified === '') changes.last_verified = null;
  if (changes.source_platform) changes.source_platform = changes.source_platform.trim();
  if (typeof changes.source_row_id === 'string') changes.source_row_id = changes.source_row_id.trim() || null;
  const { settings, aliases } = await getInventoryConfig();
  const changed = current.map((r) => r.id === id ? { ...r, ...changes, confirmed_by: null, confirmed_at: null, blocked_reason: null, blocked_by: null, blocked_at: null, status: 'Check first' as const, sample: false } : r);
  const sellerChecked = await checkSellerFiles([changed.find((r) => r.id === id)!]);
  const after = checkListings(changed.map((r) => r.id === id ? sellerChecked[0] : r), undefined, settings, aliases);
  const updated = after.find((r) => r.id === id)!;
  if (!hasInventoryDatabase()) localListings = after;
  if (!hasInventoryDatabase()) saveLocalState();
  else if (before.sample) {
    await request('rpc/replace_inventory', { method: 'POST', body: JSON.stringify({ p_rows: [{ ...updated, sample: false }] }) });
  } else await request('inventory_listings?on_conflict=id', { method: 'POST', body: JSON.stringify(after.filter((r) => !r.sample)) });
  await writeHistory([
    { listing_id: id, old_value: before, new_value: updated, who: actor, why },
    ...current.filter((old) => old.id !== id && (() => { const next = after.find((r) => r.id === old.id); return next && (old.status !== next.status || JSON.stringify(old.reasons) !== JSON.stringify(next.reasons)); })())
      .map((old) => ({ listing_id: old.id, old_value: old, new_value: after.find((r) => r.id === old.id), who: actor, why: `Checks rerun after editing ${before.site_or_app}` })),
  ]);
  return getListings();
}
export async function blockListing(id: string, reason: string, actor: string): Promise<Listing[]> {
  if (!reason.trim()) throw new Error('Give a reason for blocking this listing.');
  const current = await getListings(); const before = current.find((r) => r.id === id);
  if (!before) throw new Error('Inventory row was not found.');
  const { settings, aliases } = await getInventoryConfig();
  const after = checkListings(current.map((r) => r.id === id ? { ...r, sample: false, blocked_reason: reason.trim(), blocked_by: actor, blocked_at: new Date().toISOString() } : r), undefined, settings, aliases);
  const updated = after.find((r) => r.id === id)!;
  if (!hasInventoryDatabase()) localListings = after;
  if (!hasInventoryDatabase()) saveLocalState();
  else if (before.sample) await request('rpc/replace_inventory', { method: 'POST', body: JSON.stringify({ p_rows: [{ ...updated, sample: false }] }) });
  else await request('inventory_listings?on_conflict=id', { method: 'POST', body: JSON.stringify(after.filter((r) => !r.sample)) });
  await writeHistory([{ listing_id: id, old_value: before, new_value: updated, who: actor, why: `Blocked listing: ${reason.trim()}` }]);
  return getListings();
}
export async function confirmListing(id: string, actor: string): Promise<Listing[]> {
  const current = await getListings(); const before = current.find((r) => r.id === id);
  if (!before) throw new Error('Inventory row was not found.');
  const { settings, aliases } = await getInventoryConfig(); const after = checkListings(current.map((r) => r.id === id ? { ...r, sample: false, confirmed_by: actor, confirmed_at: new Date().toISOString() } : r), undefined, settings, aliases);
  const updated = after.find((r) => r.id === id)!;
  if (updated.status === 'Blocked') throw new Error(`Cannot confirm this blocked listing: ${updated.reasons.join(' ')}`);
  if (!hasInventoryDatabase()) localListings = after;
  if (!hasInventoryDatabase()) saveLocalState();
  else if (before.sample) await request('rpc/replace_inventory', { method: 'POST', body: JSON.stringify({ p_rows: [{ ...updated, sample: false }] }) });
  else await request('inventory_listings?on_conflict=id', { method: 'POST', body: JSON.stringify(after.filter((r) => !r.sample)) });
  await writeHistory([{ listing_id: id, old_value: before, new_value: updated, who: actor, why: 'Person confirmed inventory after checks passed' }]);
  return getListings();
}
export async function resetListings(): Promise<Listing[]> {
  const old = (await getListings()).filter((r) => !r.sample);
  if (!hasInventoryDatabase()) localListings = sampleListings();
  if (!hasInventoryDatabase()) saveLocalState();
  else await request('inventory_listings?id=not.is.null', { method: 'DELETE' });
  await writeHistory(old.map((r) => ({ listing_id: r.id, old_value: r, new_value: null, who: 'Planner', why: 'Reset inventory to sample data' })));
  return getListings();
}
export async function getListingHistory(id?: string): Promise<ListingHistory[]> {
  if (!hasInventoryDatabase()) return id ? localHistory.filter((h) => h.listing_id === id) : localHistory;
  return request<ListingHistory[]>(`inventory_history?select=*&${id ? `listing_id=eq.${encodeURIComponent(id)}&` : ''}order=at.desc`);
}
async function writeHistory(entries: Omit<ListingHistory, 'id' | 'at'>[]) {
  if (!entries.length) return;
  if (!hasInventoryDatabase()) { localHistory = [...entries.map((e) => ({ ...e, id: crypto.randomUUID(), at: new Date().toISOString() })), ...localHistory]; saveLocalState(); return; }
  await request('inventory_history', { method: 'POST', body: JSON.stringify(entries) });
}
