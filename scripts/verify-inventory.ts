import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { checkListings, inspectWorkbook, type Listing } from '../server/modules/inventory-catalog';
import { intakeBrief } from '../server/modules/m1-intake';

const workbook = new ExcelJS.Workbook();
const digital = workbook.addWorksheet('Digital');
digital.addRow(['row_id','site_or_app','platform','environment','media_type','reach_m','floor_cpm_inr','language','category','seller','deal_id','source_url','last_verified']);
digital.addRow(['dup-1','example  site.com','Browser','CTV','Audio','not numeric',0,'Multilingual','Kids Zone','','','https://example.com','bad-date']);
digital.addRow(['dup-1','example  site.com','Browser','CTV','Audio',-3,-5,'Hindi, English','News','','','','2026-01-01']);
digital.addRow(['','example.com','App','App','Display',400,20,'Hindi; Engish','News','','','','2026-14-44']);
digital.addRow(['news-app','ndtv app','Mobile OTT','App, OTT','Video',20,200,'Hindi','News','','','','2026-01-01']);
digital.addRow(['meta','facebook.com','Web','Web','Display',12,80,'English','Social','','','','2026-01-01']);
digital.addRow(['ctv','sampletv.com','CTV','CTV','Video',10,200,'Hindi','Entertainment','','','','2026-01-01']);
const tv = workbook.addWorksheet('TV');
tv.addRow(['channel','genre','date','time_band','break','seconds_available','booked_advertiser','booked_category']);
tv.addRow(['Test TV','GEC','','peak','B1',0,'','']);
const audience = workbook.addWorksheet('Audience');
audience.addRow(['site_or_app','state','gender','age_band','income_band','share_pct','period','source','date']);
audience.addRow(['example.com','Uttar Pradesh','Women','25-34','Under 50k',60,'Q1 2026','Survey','2026-01-01']);
audience.addRow(['example.com','Uttar Pradesh','Men','35-44','50k+',50,'Q1 2026','Survey','2026-01-01']);
const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
writeFileSync(join(process.cwd(), 'samples', 'inventory-bad.xlsx'), bytes);
const review = await inspectWorkbook(bytes, 'Bad sample source');
const messages = review.problems.map((p) => p.message).join('\n');
for (const phrase of [
  'Duplicate row_id', 'Duplicate listing', 'Missing row_id', 'Unknown platform', 'environment mismatch', 'Unexpected media type',
  'must be numeric', 'greater than zero', 'extra or double spaces', 'unknown or misspelt language',
  'comma', 'Language order', 'Multilingual', 'not on the approved site list', 'Non-news site',
  'Audience may include minors', 'News app is tagged', 'Meta property', 'Prove ad availability',
  'Reach is above', 'CPM is outside', 'seconds_available must be greater than zero',
  'income period does not say whether it is monthly', 'audience shares total', 'Source date is malformed',
  'ads.txt/app-ads.txt was not checked', 'A person has not confirmed', 'looks like a website but platform is App',
]) assert(messages.toLowerCase().includes(phrase.toLowerCase()), `Expected bad sample check: ${phrase}`);
assert(review.rows.every((r) => r.status !== 'Ready'), 'Invalid rows must not become Ready.');

const missingSheetBook = new ExcelJS.Workbook();
missingSheetBook.addWorksheet('TV').addRow(['channel','genre','date','time_band','break','seconds_available','booked_advertiser','booked_category']);
const missingSheet = await inspectWorkbook(Buffer.from(await missingSheetBook.xlsx.writeBuffer()), 'Bad sample');
assert(missingSheet.problems.some((p) => p.message === 'Missing required sheet “Digital”.'));

const valid: Listing = { id:'a', source_row_id:'a', site_or_app:'jiostar.in', platform:'Web', environment:'Web', media_type:'Display', reach_m:10, floor_cpm_inr:80, language:'English, Hindi', category:'Entertainment', seller:null, deal_id:null, source_url:'https://jiostar.in', last_verified:'2026-01-01', source_platform:'Source A', status:'Check first', reasons:[], next_step:'', sample:false, seller_lines:['jiostar.in, seller, DIRECT'], seller_check_status:'checked', confirmed_by:'planner@example.com', confirmed_at:'2026-01-02T00:00:00Z' };
assert.equal(checkListings([valid])[0].status, 'Ready');
const conflicting = checkListings([valid, { ...valid, id:'b', source_row_id:'b', source_platform:'Source B', floor_cpm_inr:90 }]);
assert(conflicting.every((r) => r.reasons.some((reason) => reason.includes('Sources disagree'))));
const edited = checkListings([{ ...valid, floor_cpm_inr:90, confirmed_by:null, confirmed_at:null }])[0];
assert.equal(edited.status, 'Check first', 'An edit clears human confirmation and resets status.');
const missingColumnBook = new ExcelJS.Workbook();
missingColumnBook.addWorksheet('Digital').addRow(['site_or_app','platform','environment','media_type','reach_m','floor_cpm_inr','language']);
missingColumnBook.addWorksheet('TV').addRow(['channel','genre','date','time_band','break','seconds_available','booked_advertiser','booked_category']);
const missingColumn = await inspectWorkbook(Buffer.from(await missingColumnBook.xlsx.writeBuffer()), 'Bad sample');
assert(missingColumn.problems.some((p) => p.message.includes('missing required column') && p.message.includes('row_id')));

const sampleBriefText = readFileSync(join(process.cwd(), 'samples', 'brief-email.txt'), 'utf8');
const mappedBrief = await intakeBrief('email', Buffer.from(sampleBriefText));
assert.equal(mappedBrief.agency, 'Bluekite Media');
assert.equal(mappedBrief.client, 'Fizzwell Beverages');
assert.equal(mappedBrief.budget.total, 45_000_000);
assert.deepEqual(mappedBrief.genres.map((g) => g.genre), ['GEC', 'Sports', 'OTT']);
assert.deepEqual(mappedBrief.adLengths.map((length) => length.seconds), [30, 10]);
assert(mappedBrief.regions.states.includes('Maharashtra'));
const monthFirstBrief = await intakeBrief('email', Buffer.from(sampleBriefText.replace('20 Oct to 12 Nov', 'Oct 20 to Nov 12')));
assert.equal(monthFirstBrief.startDate, mappedBrief.startDate, 'Month-first dates should map to the same dates.');
assert.equal(monthFirstBrief.endDate, mappedBrief.endDate);
const numericDateBrief = await intakeBrief('email', Buffer.from(sampleBriefText.replace('20 Oct to 12 Nov', '20/10/2026 - 12/11/2026')));
assert.equal(numericDateBrief.startDate, mappedBrief.startDate, 'DD/MM/YYYY date ranges should map deterministically.');
assert.equal(numericDateBrief.endDate, mappedBrief.endDate);
console.log(`Validated ${review.rows.length} deliberately bad workbook rows and rejected missing sheets and columns.`);
