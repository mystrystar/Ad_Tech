// M5: human gate. Holds the proposal, its flags and every planner decision. Nothing reaches M6 without acceptance.
import { randomUUID } from 'node:crypto';
import { mock, store } from '../data';
import type { ApprovalLogEntry, BriefRecord, Flag, LengthDecision, Medium, PlanLine, Proposal, RateChoice, Step, StepState, TimeBand } from '../types';
import { budgetFields, deriveTargetMedium, missingFields } from './m1-intake';
import { checkLiveInventory } from './m2-inventory';
import { discountPct, formatRate, limitFor, priceInventory, rateKey } from './m3-pricing';
import { assignSlots, budgetStatus, buildPlan, checkAdLengths, lengthKey, lineAmount } from './m4-plan';
import { expandRegions } from './m0-knowledge';
import { writeToSalesforce } from './m6-salesforce';

export class ReviewError extends Error {}

const now = () => new Date().toISOString();
const STEPS: Step[] = ['brief', 'inventory', 'pricing', 'plan', 'review', 'salesforce'];

export async function createProposal(brief: BriefRecord): Promise<Proposal> {
  const proposal: Proposal = {
    id: `P-${randomUUID().slice(0, 8).toUpperCase()}`, createdAt: now(), updatedAt: now(), status: 'awaiting_confirmation', currentStep: 'brief', planEdited: false,
    brief, rateDecisions: {}, lengthDecisions: {}, discountApprovals: {}, plan: null, inventorySummary: null,
    flags: [], versions: [], rejectionReason: null, salesforceRecordId: null,
  };
  await store.saveProposal(proposal);
  return proposal;
}

async function requireProposal(id: string): Promise<Proposal> {
  const proposal = await store.proposal(id);
  if (!proposal) throw new ReviewError('Proposal not found.');
  return proposal;
}
async function requireInReview(id: string): Promise<Proposal> {
  const proposal = await requireProposal(id);
  if (proposal.status !== 'in_review') throw new ReviewError(`This proposal is ${proposal.status.replace(/_/g, ' ')} and can no longer be changed.`);
  return proposal;
}

const mediumName = (medium: Medium) => (medium === 'ott' ? 'OTT' : 'linear');

// Recalculates every flag from the current plan and decisions, so edits can never leave a stale flag behind.
async function computeFlags(proposal: Proposal): Promise<Flag[]> {
  const { brief, plan } = proposal;
  if (!plan) return [];
  const flags: Flag[] = [{
    key: 'unverified', type: 'unverified_inventory', status: 'info', blocking: false,
    message: 'Inventory data is unverified. Check before confirming with the agency.',
  }];
  const inventory = await checkLiveInventory(brief);
  const pricing = priceInventory(brief, inventory, proposal.rateDecisions);
  for (const option of pricing.options) {
    const channel = inventory.eligibleChannels.find((item) => item.channel.id === option.channelId)?.channel;
    if (channel?.catalogStatus === 'Check first') flags.push({ key: `inventory|${option.channelId}`, type: 'unverified_inventory', status: 'info', blocking: false, channelName: channel.name, message: `${channel.name}: Check first. ${[...new Set(channel.catalogReasons ?? [])].join(' ')}` });
  }
  const planned = new Set(plan.lines.map((line) => rateKey(line.channelId, line.timeBand)));
  for (const option of pricing.options) {
    const key = rateKey(option.channelId, option.timeBand);
    if (!option.hasConflict || !planned.has(key)) continue;
    const decided = Boolean(proposal.rateDecisions[key]);
    flags.push({
      key: `rate|${key}`, type: 'rate_conflict', status: decided ? 'decided' : 'open', blocking: !decided,
      channelName: option.channelName, channelId: option.channelId, timeBand: option.timeBand, cardRate: option.cardRate, lastYearRate: option.lastYearRate!,
      rate: option.chosenRate, discountPct: option.discountIfLastYearPct!, limitPct: option.limitPct, recommendation: option.recommendation!.reason,
      message: `${option.channelName} ${option.timeBand}: rate card ${formatRate(option.cardRate, option.medium)}, last year ${formatRate(option.lastYearRate!, option.medium)}.`,
    });
  }

  const seen = new Set<string>();
  for (const line of plan.lines) {
    const discount = discountPct(line.cardRate, line.rate);
    const limit = limitFor(line.channelId, line.genre);
    const key = `discount|${line.channelId}|${line.timeBand}|${line.rate}`;
    if (discount <= limit || seen.has(key)) continue;
    seen.add(key);
    const approval = proposal.discountApprovals[key];
    let status: Flag['status'] = 'pending_planner';
    if (approval?.secondDecision === 'rejected') status = 'rejected';
    else if (approval?.secondDecision === 'approved') status = 'approved';
    else if (approval) status = 'pending_second_approver';
    flags.push({
      key, type: 'discount_breach', status, blocking: status !== 'approved',
      channelName: line.channelName, channelId: line.channelId, timeBand: line.timeBand, rate: line.rate, cardRate: line.cardRate, discountPct: discount, limitPct: limit,
      secondApproverId: approval?.secondApproverId ?? null,
      message: `${line.channelName} ${line.timeBand}: discount of ${discount}% is above the limit of ${limit}%.`,
    });
  }

  for (const check of plan.lengthChecks) {
    if (check.ok) continue;
    const decision = proposal.lengthDecisions[lengthKey(check.medium, check.seconds)];
    const statuses: Record<LengthDecision, Flag['status']> = { adjust: 'adjusted', keep: 'acknowledged', remove: 'removed' };
    flags.push({
      key: `length|${check.medium}|${check.seconds}`, type: 'ad_length_mismatch', status: decision ? statuses[decision] : 'open', blocking: false,
      medium: check.medium, seconds: check.seconds, nearestSeconds: check.nearestSeconds,
      recommendation: `Plan it at ${check.nearestSeconds} sec, the nearest allowed length. The agency will need to supply that cut.`,
      message: `${check.seconds} sec isn't allowed on ${mediumName(check.medium)} (allowed: ${check.minSeconds} to ${check.maxSeconds} sec).`,
    });
  }

  if (plan.budget.state !== 'within') {
    flags.push({
      key: 'budget', type: 'budget', status: 'info', blocking: false,
      message: `Plan total is ${plan.budget.state} the allowed range by ₹${Math.abs(plan.budget.total - (plan.budget.state === 'over' ? plan.budget.max : plan.budget.min)).toLocaleString('en-IN')}.`,
    });
  }
  plan.notes.forEach((note, index) => flags.push({ key: `note|${index}`, type: 'budget', status: 'info', blocking: false, message: note }));
  return flags;
}

export function stepStates(proposal: Proposal): Record<Step, StepState> {
  const { status, currentStep, flags, plan } = proposal;
  if (status === 'accepted') return Object.fromEntries(STEPS.map((step) => [step, 'done'])) as Record<Step, StepState>;
  const needsAttention: Record<Step, boolean> = {
    brief: false, inventory: false,
    pricing: flags.some((f) => f.blocking),
    plan: flags.some((f) => f.type === 'budget' || (f.type === 'ad_length_mismatch' && f.status === 'open')) || Boolean(plan?.notes.length),
    review: status === 'rejected',
    salesforce: false,
  };
  const drafted = status !== 'awaiting_confirmation';
  return Object.fromEntries(STEPS.map((step) => {
    if (needsAttention[step]) return [step, 'needs_attention'];
    if (step === currentStep) return [step, 'in_progress'];
    if (step === 'salesforce' || step === 'review' || !drafted) return [step, 'not_started'];
    return [step, 'done'];
  })) as Record<Step, StepState>;
}

// Discount approvals tied to a rate that is no longer in the plan stop counting.
async function syncLog(proposal: Proposal) {
  const active = new Set(proposal.flags.map((f) => f.key));
  const rows = (await store.approvals()).map((row) =>
    row.proposalId === proposal.id && row.flagType === 'discount_breach' && !active.has(row.flagKey) && row.status !== 'superseded'
      ? { ...row, status: 'superseded', updatedAt: now() } : row);
  await store.saveApprovals(rows);
}

type LogFields = Pick<ApprovalLogEntry, 'flagKey' | 'flagType' | 'flag' | 'plannerDecision' | 'secondApprover' | 'status'> & Partial<Pick<ApprovalLogEntry, 'channel' | 'discountPct' | 'limitPct'>>;

async function logDecision(proposal: Proposal, fields: LogFields) {
  const rows = await store.approvals();
  const entry: ApprovalLogEntry = { channel: null, discountPct: null, limitPct: null, ...fields, id: randomUUID(), proposalId: proposal.id, updatedAt: now() };
  const index = rows.findIndex((row) => row.proposalId === proposal.id && row.flagKey === fields.flagKey);
  if (index >= 0) rows[index] = { ...entry, id: rows[index].id };
  else rows.push(entry);
  await store.saveApprovals(rows);
}

async function commit(proposal: Proposal, action: string): Promise<Proposal> {
  proposal.flags = await computeFlags(proposal);
  if (proposal.plan) {
    proposal.versions.push({ version: proposal.versions.length + 1, at: now(), action, total: proposal.plan.budget.total, lineCount: proposal.plan.lines.length });
  }
  await store.saveProposal(proposal);
  await syncLog(proposal);
  return proposal;
}

async function runPlanning(proposal: Proposal) {
  const inventory = await checkLiveInventory(proposal.brief);
  const pricing = priceInventory(proposal.brief, inventory, proposal.rateDecisions);
  proposal.plan = buildPlan(proposal.brief, inventory, pricing, proposal.lengthDecisions);
  proposal.inventorySummary = { freeCount: inventory.free.length, blockedCount: inventory.blocked.length, excludedChannels: inventory.excludedChannels, sampleData: inventory.sampleData };
  proposal.planEdited = false;
}

export interface BriefEdits {
  agency: string; client: string; category: string; budgetTotal: number; startDate: string; endDate: string;
  audience: string; nccs: string[]; regions: string; blockedCategory: string; rateInstructionType: BriefRecord['rateInstruction']['type'];
  genres: { genre: string; sharePct: number }[]; adLengths: { seconds: number; sharePct: number }[];
  next: Extract<Step, 'inventory' | 'review' | 'plan'>;
}

// The planner checks the parsed brief, fixes anything, and only then planning starts. Saving again re-runs every later step.
export async function confirmBrief(id: string, edits: BriefEdits): Promise<Proposal> {
  const proposal = await requireProposal(id);
  if (proposal.status === 'accepted' || proposal.status === 'rejected') throw new ReviewError(`This proposal is ${proposal.status} and can no longer be changed.`);
  const brief = proposal.brief;
  const { tolerancePct, taxPct, allIn, raw } = brief.budget;
  const genres = edits.genres.filter((g) => g.sharePct > 0).map((g) => {
    const existing = brief.genres.find((b) => b.genre === g.genre);
    const medium: Medium = g.genre === 'OTT' ? 'ott' : 'linear';
    return { raw: existing?.raw ?? g.genre, genre: g.genre, medium, sharePct: g.sharePct };
  });
  const genreTotal = genres.reduce((sum, g) => sum + g.sharePct, 0);
  if (genres.length && Math.abs(genreTotal - 100) > 1) throw new ReviewError(`The genre split adds up to ${genreTotal}%. It needs to add up to 100%.`);
  const updated: BriefRecord = {
    ...brief,
    agency: edits.agency?.trim() || null, client: edits.client?.trim() || null, category: edits.category?.trim() || null,
    budget: budgetFields(raw, edits.budgetTotal > 0 ? edits.budgetTotal : null, allIn, tolerancePct, taxPct),
    startDate: edits.startDate || null, endDate: edits.endDate || null, audience: edits.audience?.trim() || null,
    nccs: edits.nccs, regions: { raw: [edits.regions], states: expandRegions(edits.regions).states },
    genres, targetMedium: deriveTargetMedium(genres),
    adLengths: edits.adLengths.filter((l) => l.seconds > 0 && l.sharePct > 0).map((l) => ({ raw: `${l.seconds} sec`, seconds: l.seconds, sharePct: l.sharePct })),
    rateInstruction: { ...brief.rateInstruction, type: edits.rateInstructionType },
    separationRule: { ...brief.separationRule, blockedCategory: edits.blockedCategory?.trim() || null },
  };
  updated.missingFields = missingFields(updated);
  if (updated.missingFields.length) throw new ReviewError(`Fill in: ${updated.missingFields.join(', ')}.`);
  if (updated.startDate! > updated.endDate!) throw new ReviewError('The start date must be before the end date.');

  const firstRun = proposal.status === 'awaiting_confirmation';
  proposal.brief = updated;
  proposal.status = 'in_review';
  proposal.currentStep = edits.next;
  await runPlanning(proposal);
  return commit(proposal, firstRun ? 'Copilot drafted the plan from the confirmed brief' : 'Plan re-run after a brief change');
}

// Moves the planner on without changing anything the copilot worked out.
export async function moveToStep(id: string, step: Step): Promise<Proposal> {
  const proposal = await requireInReview(id);
  if (!STEPS.includes(step) || step === 'salesforce') throw new ReviewError('That step cannot be opened yet.');
  proposal.currentStep = step;
  await store.saveProposal(proposal);
  return proposal;
}

// Review's Edit: go back to a step and re-run the checks from there onward. The plan step keeps manual edits.
export async function editFromStep(id: string, step: Step): Promise<Proposal> {
  const proposal = await requireInReview(id);
  if (!['brief', 'inventory', 'pricing', 'plan'].includes(step)) throw new ReviewError('Choose Brief, Inventory, Pricing or Plan.');
  proposal.currentStep = step;
  if (step === 'plan') refreshPlanChecks(proposal);
  else await runPlanning(proposal);
  return commit(proposal, `Planner went back to ${step}, checks re-run`);
}

async function setRate(proposal: Proposal, channelId: string, timeBand: TimeBand, decision: RateChoice, rate?: number) {
  const key = rateKey(channelId, timeBand);
  const inventory = await checkLiveInventory(proposal.brief);
  const find = () => priceInventory(proposal.brief, inventory, proposal.rateDecisions).options.find((o) => o.channelId === channelId && o.timeBand === timeBand);
  const before = find();
  if (!before) throw new ReviewError('That channel and time band have no free inventory for this brief.');
  if (decision === 'manual' && !(Number(rate) > 0)) throw new ReviewError('Enter a rate above zero.');
  if (decision === 'last_year' && before.lastYearRate === null) throw new ReviewError('There is no last year rate for this channel.');
  proposal.rateDecisions[key] = decision === 'manual' ? { choice: decision, rate: Number(rate) } : { choice: decision };
  const after = find()!;
  if (before.hasConflict) {
    await logDecision(proposal, {
      flagKey: `rate|${key}`, flagType: 'rate_conflict', flag: `${before.channelName} ${timeBand}`, channel: before.channelName,
      plannerDecision: `Use ${formatRate(after.chosenRate, after.medium)}`, secondApprover: null, status: 'decided',
    });
  }
  return after.chosenRate !== before.chosenRate;
}

// A confirmed suggestion changes no numbers, so manual plan edits survive. A different rate re-runs the plan to stay on budget.
export async function decideRate(id: string, channelId: string, timeBand: TimeBand, decision: RateChoice, rate?: number): Promise<Proposal> {
  const proposal = await requireInReview(id);
  if (await setRate(proposal, channelId, timeBand, decision, rate)) await runPlanning(proposal);
  return commit(proposal, `Rate decision: ${channelId} ${timeBand}`);
}

function refreshPlanChecks(proposal: Proposal) {
  const plan = proposal.plan!;
  plan.budget = budgetStatus(proposal.brief, plan.lines);
  plan.lengthChecks = checkAdLengths(proposal.brief, plan.lines);
}

// The planner approves and picks the second approver in one step. One or many breaches can go to the same person.
export async function plannerDiscountApproval(id: string, flagKeys: string[], secondApproverId: string): Promise<Proposal> {
  const proposal = await requireInReview(id);
  const approver = mock.approvers.find((a) => a.id === secondApproverId);
  if (!approver) throw new ReviewError('Choose a second approver.');
  for (const flagKey of flagKeys) {
    const flag = proposal.flags.find((f) => f.key === flagKey && f.type === 'discount_breach');
    if (!flag) throw new ReviewError('This discount flag no longer applies.');
    proposal.discountApprovals[flagKey] = { plannerDecision: 'approved', secondApproverId: approver.id, secondDecision: null };
    await logDecision(proposal, {
      flagKey, flagType: 'discount_breach', flag: flag.message, channel: `${flag.channelName} ${flag.timeBand}`, discountPct: flag.discountPct!, limitPct: flag.limitPct!,
      plannerDecision: 'Approved', secondApprover: approver.name, status: 'pending_second_approver',
    });
  }
  return commit(proposal, 'Planner approved a discount and sent it for second approval');
}

// Simulated for the MVP: the Approvals screen acts as the person the planner picked.
export async function secondApproverDecision(id: string, flagKey: string, decision: 'approved' | 'rejected'): Promise<Proposal> {
  const proposal = await requireInReview(id);
  const flag = proposal.flags.find((f) => f.key === flagKey && f.type === 'discount_breach');
  const approval = proposal.discountApprovals[flagKey];
  if (!flag || !approval || flag.status !== 'pending_second_approver') throw new ReviewError('This approval is not waiting on a second approver.');
  approval.secondDecision = decision;
  const approver = mock.approvers.find((a) => a.id === approval.secondApproverId)!;
  await logDecision(proposal, {
    flagKey, flagType: 'discount_breach', flag: flag.message, channel: `${flag.channelName} ${flag.timeBand}`, discountPct: flag.discountPct!, limitPct: flag.limitPct!,
    plannerDecision: 'Approved', secondApprover: approver.name, status: decision,
  });
  return commit(proposal, `Second approver ${decision}`);
}

async function setLength(proposal: Proposal, medium: Medium, seconds: number, decision: LengthDecision) {
  const key = lengthKey(medium, seconds);
  const changesPlan = (proposal.lengthDecisions[key] ?? 'adjust') !== decision;
  proposal.lengthDecisions[key] = decision;
  await logDecision(proposal, {
    flagKey: `length|${medium}|${seconds}`, flagType: 'ad_length_mismatch', flag: `${mediumName(medium)} ${seconds} sec`,
    plannerDecision: { adjust: 'Moved to the nearest allowed length', keep: 'Kept as the brief asked', remove: 'Removed from the plan' }[decision], secondApprover: null, status: 'decided',
  });
  return changesPlan;
}

export async function decideLength(id: string, medium: Medium, seconds: number, decision: LengthDecision): Promise<Proposal> {
  const proposal = await requireInReview(id);
  if (await setLength(proposal, medium, seconds, decision)) await runPlanning(proposal);
  return commit(proposal, `Ad length decision: ${mediumName(medium)} ${seconds} sec`);
}

// One click for every open suggestion. It is still the planner's decision, and it is logged as theirs.
export async function acceptSuggestions(id: string): Promise<Proposal> {
  const proposal = await requireInReview(id);
  const pricing = priceInventory(proposal.brief, await checkLiveInventory(proposal.brief), proposal.rateDecisions);
  let changed = false;
  for (const flag of proposal.flags.filter((f) => f.status === 'open')) {
    if (flag.type === 'rate_conflict') {
      const option = pricing.options.find((o) => o.channelId === flag.channelId && o.timeBand === flag.timeBand)!;
      changed = await setRate(proposal, option.channelId, option.timeBand, option.recommendation!.choice) || changed;
    }
    if (flag.type === 'ad_length_mismatch') changed = await setLength(proposal, flag.medium!, flag.seconds!, 'adjust') || changed;
  }
  if (changed) await runPlanning(proposal);
  return commit(proposal, 'Planner accepted the copilot suggestions');
}

export interface PlanEdits { lines?: { id: string; units?: number; remove?: boolean }[] }

export async function editPlan(id: string, edits: PlanEdits): Promise<Proposal> {
  const proposal = await requireInReview(id);
  const plan = proposal.plan!;
  const lines: PlanLine[] = structuredClone(plan.lines);

  for (const edit of edits.lines ?? []) {
    const index = lines.findIndex((line) => line.id === edit.id);
    if (index < 0) throw new ReviewError('A plan line was not found. Reload the proposal and try again.');
    if (edit.remove) {
      lines.splice(index, 1);
      continue;
    }
    const line = lines[index];
    if (edit.units !== undefined) {
      if (!Number.isInteger(edit.units) || edit.units <= 0) throw new ReviewError('Spots and impressions must be whole numbers above zero.');
      line.units = edit.units;
    }
    line.amount = lineAmount(line);
  }

  const shortfall = assignSlots(lines, await checkLiveInventory(proposal.brief));
  if (shortfall) throw new ReviewError(shortfall);
  plan.lines = lines;
  proposal.planEdited = true;
  refreshPlanChecks(proposal);
  return commit(proposal, 'Planner edited the plan');
}

export async function rebuild(id: string): Promise<Proposal> {
  const proposal = await requireInReview(id);
  await runPlanning(proposal);
  return commit(proposal, 'Plan rebuilt to fit the budget');
}

export async function acceptProposal(id: string): Promise<Proposal> {
  const proposal = await requireInReview(id);
  const blockers = proposal.flags.filter((f) => f.blocking);
  if (blockers.length) throw new ReviewError(`Resolve ${blockers.length} open flag(s) first.`);
  if (!proposal.plan?.lines.length) throw new ReviewError('The plan has no lines to accept.');
  proposal.status = 'accepted';
  proposal.currentStep = 'salesforce';
  proposal.salesforceRecordId = (await writeToSalesforce(proposal)).id;
  await store.saveProposal(proposal);
  return proposal;
}

export async function rejectProposal(id: string, reason: string): Promise<Proposal> {
  const proposal = await requireInReview(id);
  if (!reason?.trim()) throw new ReviewError('Give a reason for rejecting.');
  proposal.status = 'rejected';
  proposal.rejectionReason = reason.trim();
  proposal.currentStep = 'review';
  await store.saveProposal(proposal);
  // A rejected proposal has nothing left to approve, so its pending approvals drop off the Approvals screen.
  await store.saveApprovals((await store.approvals()).map((row) =>
    row.proposalId === id && row.status === 'pending_second_approver' ? { ...row, status: 'superseded', updatedAt: now() } : row));
  return proposal;
}

// Lets the planner start again from the same brief after a rejection.
export async function replanFromRejected(id: string): Promise<Proposal> {
  const old = await requireProposal(id);
  if (old.status !== 'rejected') throw new ReviewError('Only a rejected proposal can be replanned.');
  return createProposal(old.brief);
}

export async function pricingFor(proposal: Proposal) {
  if (proposal.status === 'awaiting_confirmation') return null;
  return priceInventory(proposal.brief, await checkLiveInventory(proposal.brief), proposal.rateDecisions);
}

// Preselects the approver the planner last picked. They can still choose anyone.
export async function suggestedApproverId() {
  const lastName = (await store.approvals()).filter((row) => row.flagType === 'discount_breach' && row.secondApprover).at(-1)?.secondApprover;
  return mock.approvers.find((a) => a.name === lastName)?.id ?? null;
}
