import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { dashboard, discountApprovals } from './dashboard';
import { mock, store } from './data';
import { intakeBrief } from './modules/m1-intake';
import { formatFromFilename } from './modules/m1-intake/parsers';
import { checkLiveInventory, inventoryRows } from './modules/m2-inventory';
import ExcelJS from 'exceljs';
import { checkListings, inspectWorkbook, inventoryTemplateColumns } from './modules/inventory-catalog';
import { checkSellerFiles } from './modules/seller-files';
import { addListings, blockListing, confirmListing, deleteInventoryAlias, getInventoryConfig, getListingHistory, getListings, replaceListings, resetListings, saveInventoryAlias, saveInventorySettings, updateListing } from './inventory-store';
import {
  acceptProposal, acceptSuggestions, confirmBrief, createProposal, decideLength, decideRate, editFromStep, editPlan, moveToStep, plannerDiscountApproval,
  pricingFor, rebuild, rejectProposal, replanFromRejected, ReviewError, secondApproverDecision, stepStates, suggestedApproverId,
} from './modules/m5-review';
import type { Proposal, SourceFormat } from './types';

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
app.use(express.json({ limit: '2mb' }));
app.use('/api', async (req, res, next) => {
  if (req.method === 'GET' && req.path === '/inventory/template') { next(); return; }
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    if (process.env.NETLIFY === 'true') { res.status(503).json({ error: 'Supabase Auth is not configured on the server.' }); return; }
    next(); return;
  }
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) { res.status(401).json({ error: 'Sign in to use Planner Copilot.' }); return; }
  try {
    const response = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!response.ok) { res.status(401).json({ error: 'Your session has expired. Sign in again.' }); return; }
    (req as Request & { user?: { id: string; email?: string } }).user = await response.json(); next();
  } catch (error) { next(error); }
});

const SAMPLES: Record<SourceFormat, string> = { email: 'brief-email.txt', pdf: 'brief.pdf', excel: 'brief.xlsx' };

const withPricing = async (proposal: Proposal) => ({ ...proposal, pricing: await pricingFor(proposal), stepStates: stepStates(proposal), suggestedApproverId: await suggestedApproverId() });
const send = async (res: Response, proposal: Promise<Proposal> | Proposal) => { res.json(await withPricing(await proposal)); };
const param = (req: Request, name: string) => String(req.params[name]);

app.get('/api/dashboard', async (_req, res) => { res.json(await dashboard()); });
app.get('/api/approvers', (_req, res) => { res.json(mock.approvers); });
app.get('/api/knowledge-base', (_req, res) => { res.json(mock.knowledgeBase); });
app.get('/api/salesforce', async (_req, res) => { res.json(await store.salesforce()); });
app.get('/api/approvals', async (_req, res) => { res.json(await discountApprovals()); });

app.get('/api/inventory', async (_req, res) => { res.json({ rows: await getListings(), history: await getListingHistory(), ...(await getInventoryConfig()) }); });
app.get('/api/inventory/config', async (_req, res) => { res.json(await getInventoryConfig()); });
app.put('/api/inventory/settings', async (req, res) => {
  const settings = req.body?.settings;
  if (!settings || !['reachMaxM','displayCpmMin','displayCpmMax','videoCpmMin','videoCpmMax'].every((k) => Number.isFinite(Number(settings[k])) && Number(settings[k]) > 0)) throw new ReviewError('All check ranges must be positive numbers.');
  if (Number(settings.displayCpmMin) > Number(settings.displayCpmMax) || Number(settings.videoCpmMin) > Number(settings.videoCpmMax)) throw new ReviewError('Each minimum CPM must be no greater than its maximum.');
  const actor = (req as Request & { user?: { email?: string } }).user?.email || 'Planner';
  res.json({ settings: await saveInventorySettings(settings, actor) });
});
app.post('/api/inventory/aliases', async (req, res) => {
  const canonical_name = String(req.body?.canonical_name ?? '').trim(); const alias = String(req.body?.alias ?? '').trim();
  if (!canonical_name || !alias) throw new ReviewError('Enter both the canonical inventory name and its alias.');
  const actor = (req as Request & { user?: { email?: string } }).user?.email || 'Planner';
  res.json({ aliases: await saveInventoryAlias({ canonical_name, alias, platform: req.body?.platform || null }, actor) });
});
app.delete('/api/inventory/aliases/:id', async (req, res) => { const actor = (req as Request & { user?: { email?: string } }).user?.email || 'Planner'; res.json({ aliases: await deleteInventoryAlias(param(req, 'id'), actor) }); });
app.get('/api/inventory/template', async (_req, res) => {
  const workbook = new ExcelJS.Workbook();
  for (const [name, columns] of Object.entries(inventoryTemplateColumns)) {
    const sheet = workbook.addWorksheet(name); sheet.addRow(columns);
    if (name === 'Digital') sheet.addRow(['example-001', 'example.com', 'Web', 'Web', 'Display', 12, 80, 'Hindi, English', 'News', 'Example Seller', '', 'https://example.com', '2026-01-01']);
  }
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="planner-copilot-inventory-template.xlsx"'); res.send(Buffer.from(buffer));
});
app.post('/api/inventory/upload', upload.single('file'), async (req, res) => {
  if (!req.file) throw new ReviewError('Choose an .xlsx inventory file first.');
  if (!req.file.originalname.toLowerCase().endsWith('.xlsx')) throw new ReviewError('Inventory upload accepts .xlsx files only.');
  const source = String(req.body?.sourcePlatform ?? '').trim();
  if (!source) throw new ReviewError('Enter the source platform name before previewing the file.');
  const config = await getInventoryConfig();
  const preview = await inspectWorkbook(req.file.buffer, source, config.settings, config.aliases);
  if (preview.rows.length) {
    preview.problems = preview.problems.filter((problem) => !problem.message.includes('ads.txt/app-ads.txt'));
    const rows = checkListings(await checkSellerFiles(preview.rows));
    preview.rows = rows;
    rows.forEach((row, i) => row.reasons.filter((reason) => reason.includes('ads.txt/app-ads.txt')).forEach((message) => preview.problems.push({ row: i + 2, field: 'seller', message: `${row.site_or_app}: ${message}` })));
  }
  res.json(preview);
});
app.post('/api/inventory/confirm', async (req, res) => {
  const { rows, mode, reason } = req.body ?? {};
  const actor = (req as Request & { user?: { email?: string } }).user?.email || 'Planner';
  if (!Array.isArray(rows) || !rows.length) throw new ReviewError('There are no inventory rows to save.');
  if (rows.length > 10000) throw new ReviewError('An upload can contain at most 10,000 listings.');
  const saved = mode === 'replace'
    ? await replaceListings(rows, String(actor || 'Planner'), String(reason || 'Replaced inventory from reviewed upload'))
    : mode === 'add' ? await addListings(rows, String(actor || 'Planner'), String(reason || 'Added from reviewed upload')) : null;
  if (!saved) throw new ReviewError('Choose “add to current” or “replace”.');
  res.json({ rows: saved });
});
app.patch('/api/inventory/:id', async (req, res) => {
  const changes = req.body?.changes;
  if (!changes || typeof changes !== 'object') throw new ReviewError('Provide the edited inventory fields.');
  const actor = (req as Request & { user?: { email?: string } }).user?.email || 'Planner';
  const rows = await updateListing(param(req, 'id'), changes, actor, String(req.body?.why || 'Edited inventory row'));
  res.json({ rows });
});
app.post('/api/inventory/:id/confirm', async (req, res) => {
  const actor = (req as Request & { user?: { email?: string } }).user?.email || 'Planner';
  try { res.json({ rows: await confirmListing(param(req, 'id'), actor) }); }
  catch (error) { throw new ReviewError((error as Error).message); }
});
app.post('/api/inventory/:id/block', async (req, res) => {
  const actor = (req as Request & { user?: { email?: string } }).user?.email || 'Planner';
  res.json({ rows: await blockListing(param(req, 'id'), String(req.body?.reason ?? ''), actor) });
});
app.post('/api/inventory/reset', async (_req, res) => { res.json({ rows: await resetListings() }); });
app.get('/api/inventory/:id/history', async (req, res) => { res.json(await getListingHistory(param(req, 'id'))); });

app.post('/api/briefs/text', async (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  if (!text) throw new ReviewError('Paste the brief text first.');
  res.json(await createProposal(await intakeBrief('email', Buffer.from(text))));
});
app.post('/api/briefs/file', upload.single('file'), async (req, res) => {
  if (!req.file) throw new ReviewError('Choose a file first.');
  const format = formatFromFilename(req.file.originalname);
  if (!format) throw new ReviewError('Upload a .txt, .eml, .pdf or .xlsx file.');
  res.json(await createProposal(await intakeBrief(format, req.file.buffer)));
});
app.post('/api/briefs/sample/:format', async (req, res) => {
  const format = param(req, 'format') as SourceFormat;
  if (!SAMPLES[format]) throw new ReviewError('Unknown sample format.');
  res.json(await createProposal(await intakeBrief(format, readFileSync(join(process.cwd(), 'samples', SAMPLES[format])))));
});

app.get('/api/proposals/:id', async (req, res) => {
  const proposal = await store.proposal(param(req, 'id'));
  if (!proposal) throw new ReviewError('Proposal not found.');
  await send(res, proposal);
});
app.get('/api/proposals/:id/inventory', async (req, res) => {
  const proposal = await store.proposal(param(req, 'id'));
  if (!proposal) throw new ReviewError('Proposal not found.');
  if (!proposal.plan) throw new ReviewError('Confirm the brief first.');
  res.json(inventoryRows(proposal.brief, await checkLiveInventory(proposal.brief)));
});
app.post('/api/proposals/:id/confirm', async (req, res) => { await send(res, confirmBrief(param(req, 'id'), req.body)); });
app.post('/api/proposals/:id/step', async (req, res) => { await send(res, moveToStep(param(req, 'id'), req.body.step)); });
app.post('/api/proposals/:id/edit-from', async (req, res) => { await send(res, editFromStep(param(req, 'id'), req.body.step)); });
app.post('/api/proposals/:id/suggestions', async (req, res) => { await send(res, acceptSuggestions(param(req, 'id'))); });
app.post('/api/proposals/:id/rate', async (req, res) => { await send(res, decideRate(param(req, 'id'), req.body.channelId, req.body.timeBand, req.body.decision, req.body.rate)); });
app.post('/api/proposals/:id/length', async (req, res) => { await send(res, decideLength(param(req, 'id'), req.body.medium, req.body.seconds, req.body.decision)); });
app.post('/api/proposals/:id/discount/planner', async (req, res) => { await send(res, plannerDiscountApproval(param(req, 'id'), req.body.flagKeys, req.body.secondApproverId)); });
app.post('/api/proposals/:id/discount/second', async (req, res) => { await send(res, secondApproverDecision(param(req, 'id'), req.body.flagKey, req.body.decision)); });
app.post('/api/proposals/:id/edit', async (req, res) => { await send(res, editPlan(param(req, 'id'), req.body)); });
app.post('/api/proposals/:id/rebuild', async (req, res) => { await send(res, rebuild(param(req, 'id'))); });
app.post('/api/proposals/:id/accept', async (req, res) => { await send(res, acceptProposal(param(req, 'id'))); });
app.post('/api/proposals/:id/reject', async (req, res) => { await send(res, rejectProposal(param(req, 'id'), req.body.reason)); });
app.post('/api/proposals/:id/replan', async (req, res) => { res.json(await replanFromRejected(param(req, 'id'))); });

app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof ReviewError) {
    res.status(400).json({ error: error.message });
    return;
  }
  console.error(error);
  res.status(500).json({ error: error.message || 'Something went wrong on the server.' });
});

export { app };
const port = Number(process.env.PORT) || 3001;
if (process.env.NETLIFY !== 'true') app.listen(port, '127.0.0.1', (error?: Error) => {
  if (error) { console.error(`Could not start the API on port ${port}: ${error.message}`); process.exit(1); }
  console.log(`Planner Copilot API on http://127.0.0.1:${port}`);
});
