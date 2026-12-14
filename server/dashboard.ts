// Dashboard: read-only view across all modules.
import { store } from './data';
import type { Proposal } from './types';

const countOf = (proposal: Proposal, type: string, open: (status: string, blocking: boolean) => boolean) =>
  proposal.flags.filter((f) => f.type === type && open(f.status, f.blocking)).length;

function statusLabel(proposal: Proposal) {
  if (proposal.status === 'awaiting_confirmation') return 'Check the brief';
  if (proposal.status === 'accepted') return 'Accepted';
  if (proposal.status === 'rejected') return 'Rejected';
  const blockers = proposal.flags.filter((f) => f.blocking);
  if (!blockers.length) return 'Ready to accept';
  return blockers.every((f) => f.status === 'pending_second_approver') ? 'Waiting for second approval' : 'Needs your decision';
}

export async function dashboard() {
  const proposals = await store.proposals();
  const active = proposals.filter((p) => p.status === 'in_review' || p.status === 'awaiting_confirmation');
  const chips = (p: Proposal) => ({
    unverified: p.plan ? 1 : 0,
    rate: countOf(p, 'rate_conflict', (_status, blocking) => blocking),
    discount: countOf(p, 'discount_breach', (_status, blocking) => blocking),
    length: countOf(p, 'ad_length_mismatch', (status) => status === 'open'),
    budget: countOf(p, 'budget', () => true),
  });
  return {
    summary: {
      inProgress: active.length,
      awaitingAcceptance: active.filter((p) => p.status === 'in_review' && !p.flags.some((f) => f.blocking)).length,
      discountPending: active.reduce((sum, p) => sum + chips(p).discount, 0),
      openFlags: active.reduce((sum, p) => {
        const c = chips(p);
        return sum + c.rate + c.discount + c.length + c.budget;
      }, 0),
    },
    briefs: proposals.map((p) => ({
      id: p.id, status: p.status, statusLabel: statusLabel(p), currentStep: p.currentStep, agency: p.brief.agency, client: p.brief.client,
      startDate: p.brief.startDate, endDate: p.brief.endDate, budgetTotal: p.brief.budget.total, targetMedium: p.brief.targetMedium, flags: chips(p),
    })).reverse(),
  };
}

// The Approvals screen: discount breaches only, newest first.
export async function discountApprovals() {
  return (await store.approvals())
    .filter((row) => row.flagType === 'discount_breach' && row.status !== 'superseded')
    .map((row) => ({
      id: row.id, proposalId: row.proposalId, flagKey: row.flagKey, channel: row.channel, discountPct: row.discountPct, limitPct: row.limitPct,
      plannerDecision: row.plannerDecision, secondApprover: row.secondApprover, status: row.status, updatedAt: row.updatedAt,
    }))
    .reverse();
}
