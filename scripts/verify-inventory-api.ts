import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = process.env.API_BASE_URL ?? 'http://127.0.0.1:3001';
const workbook = await readFile(new URL('../samples/inventory-bad.xlsx', import.meta.url));
const before = await (await fetch(`${base}/api/inventory`)).json() as { rows: { sample: boolean }[] };
const form = new FormData();
form.append('file', new Blob([workbook]), 'inventory-bad.xlsx');
form.append('sourcePlatform', 'Bad sample source');
const response = await fetch(`${base}/api/inventory/upload`, { method: 'POST', body: form });
const preview = await response.json() as { rows: unknown[]; problems: unknown[] };
assert.equal(response.status, 200);
assert(preview.rows.length > 0);
assert(preview.problems.length > 0);
const after = await (await fetch(`${base}/api/inventory`)).json() as { rows: { sample: boolean }[] };
assert.deepEqual(after.rows, before.rows, 'Preview must not write inventory before confirmation.');
console.log(`API preview returned ${preview.rows.length} rows and ${preview.problems.length} problems without saving inventory.`);

const catalog = await (await fetch(`${base}/api/inventory`)).json() as { rows: { site_or_app: string; sample: boolean }[] };
assert(catalog.rows.length > 0 && catalog.rows.every((row) => row.sample), 'Fresh local mode should start with the sample catalogue.');
const sampleBrief = await (await fetch(`${base}/api/briefs/sample/email`, { method: 'POST' })).json() as { id: string; brief: any };
const brief = sampleBrief.brief;
const confirmBrief = await fetch(`${base}/api/proposals/${sampleBrief.id}/confirm`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    agency: brief.agency, client: brief.client, category: brief.category, budgetTotal: brief.budget.total,
    startDate: brief.startDate, endDate: brief.endDate, audience: brief.audience, nccs: brief.nccs,
    regions: brief.regions.raw.join(', '), blockedCategory: brief.separationRule.blockedCategory,
    rateInstructionType: brief.rateInstruction.type, genres: brief.genres.map(({ genre, sharePct }: any) => ({ genre, sharePct })),
    adLengths: brief.adLengths.map(({ seconds, sharePct }: any) => ({ seconds, sharePct })), next: 'inventory',
  }),
});
assert.equal(confirmBrief.status, 200, 'Sample brief should build against default sample inventory.');
const samplePlanInventory = await (await fetch(`${base}/api/proposals/${sampleBrief.id}/inventory`)).json() as { rows: { channelName: string; medium: string }[]; sampleData: boolean };
assert.equal(samplePlanInventory.sampleData, true, 'Brief inventory check should identify the same sample catalogue as demo data.');
assert(samplePlanInventory.rows.length > 0, 'Sample brief should show matching inventory rows.');
assert(samplePlanInventory.rows.some((row) => row.medium === 'linear') && samplePlanInventory.rows.some((row) => row.medium === 'ott'), 'Sample brief should show both TV and OTT inventory.');
assert(samplePlanInventory.rows.every((row) => catalog.rows.some((listing) => listing.site_or_app === row.channelName)), 'Brief inventory should come from the names in the Step 1 catalogue.');

const badListing = {
  id: crypto.randomUUID(), source_row_id: '', site_or_app: 'QA listing', platform: 'Wrong platform',
  environment: 'Web', media_type: 'Display', reach_m: 0, floor_cpm_inr: -1,
  language: 'Hindi; English', category: 'News', source_platform: 'QA source', sample: false,
};
const added = await fetch(`${base}/api/inventory/confirm`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ rows: [badListing], mode: 'add', reason: 'API check test' }),
});
assert.equal(added.status, 200, 'Local mode must accept inventory operations without Supabase.');
const addedBody = await added.json() as { rows: { id: string; status: string; reasons: string[] }[] };
const checked = addedBody.rows.find((row) => row.id === badListing.id);
assert(checked, 'New listing should appear in inventory.');
assert.equal(checked.status, 'Blocked');
assert(checked.reasons.some((reason) => reason.includes('Unknown platform')));
assert(checked.reasons.some((reason) => reason.includes('greater than zero')));
const cannotReady = await fetch(`${base}/api/inventory/${encodeURIComponent(badListing.id)}/confirm`, { method: 'POST' });
assert.equal(cannotReady.status, 400);
const readyError = await cannotReady.json() as { error: string };
assert(readyError.error.includes('Cannot confirm this blocked listing') && readyError.error.includes('Missing row_id'));

const edited = await fetch(`${base}/api/inventory/${encodeURIComponent(badListing.id)}`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ changes: { platform: 'Web', environment: 'Web', reach_m: 12, floor_cpm_inr: 80, source_row_id: 'qa-001', language: 'Hindi, English' }, why: 'Correct QA values' }),
});
assert.equal(edited.status, 200);
const editedBody = await edited.json() as { rows: { id: string; status: string; reasons: string[] }[] };
const rerun = editedBody.rows.find((row) => row.id === badListing.id);
assert(rerun);
assert.equal(rerun.status, 'Check first', 'Editing should rerun checks and clear the broken-data block.');
assert(!rerun.reasons.some((reason) => reason.includes('Unknown platform')));
const reviewed = await fetch(`${base}/api/inventory/${encodeURIComponent(badListing.id)}/confirm`, { method: 'POST' });
assert.equal(reviewed.status, 200, 'A planner should be able to record review while warnings remain.');
const reviewedBody = await reviewed.json() as { rows: { id: string; status: string; confirmed_by?: string | null }[] };
const reviewedRow = reviewedBody.rows.find((row) => row.id === badListing.id);
assert.equal(reviewedRow?.status, 'Check first', 'Human confirmation must not clear unresolved warnings.');
assert.equal(reviewedRow?.confirmed_by, 'Planner');
await fetch(`${base}/api/inventory/reset`, { method: 'POST' });
console.log('Local API add/edit checks passed: bad values were blocked, corrections reran checks, and reset restored sample data.');
