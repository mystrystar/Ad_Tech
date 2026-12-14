import { useCallback, useEffect, useState } from 'react';
import { briefUrl, get, post, type Approver, type ProposalView, type Run, type Step } from './api';
import { BriefStep } from './BriefStep';
import { InventoryStep } from './InventoryStep';
import { PlanStep } from './PlanStep';
import { PricingStep } from './PricingStep';
import { ReviewStep } from './ReviewStep';
import { SalesforceStep } from './SalesforceStep';
import { WorkflowProgress } from './WorkflowProgress';

export function BriefFlow({ id, step, approvers }: { id: string; step?: Step; approvers: Approver[] }) {
  const [proposal, setProposal] = useState<ProposalView | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { get<ProposalView>(`/proposals/${id}`).then(setProposal).catch((e) => setError(e.message)); }, [id, step]);

  const run: Run = useCallback(async (path, body = {}) => {
    setError('');
    try {
      setProposal(await post<ProposalView>(`/proposals/${id}${path}`, body));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  if (!proposal) return error ? <p className="error" role="alert">{error}</p> : <p className="sub">Loading…</p>;

  const drafted = proposal.status !== 'awaiting_confirmation';
  const reachable = (key: Step) => key === 'brief' || (drafted && (key !== 'salesforce' || proposal.status === 'accepted'));
  const shown: Step = step && reachable(step) ? step : proposal.currentStep;
  const stage = shown === 'brief' ? 2 : shown === 'inventory' ? 1 : shown === 'review' || shown === 'salesforce' ? 4 : 3;
  const editable = proposal.status === 'in_review';
  const go = (next: Step) => { location.hash = briefUrl(id, next); };
  const moveOn = async (next: Step) => {
    await run('/step', { step: next });
    go(next);
  };
  const props = { proposal, approvers, run, go: moveOn, editable };

  return (
    <>
      <div className="head">
        <div>
          <h1>{proposal.brief.client ?? 'New brief'}</h1>
          <p className="sub mt"><span className="id">{proposal.id}</span>{proposal.brief.agency ? ` · ${proposal.brief.agency}` : ''}</p>
        </div>
      </div>
      <WorkflowProgress active={stage} proposalId={id} />
      {error && <p className="banner discount" role="alert">{error}</p>}
      {shown === 'brief' && <BriefStep key={proposal.versions.length} {...props} setProposal={setProposal} goTo={go} />}
      {shown === 'inventory' && <InventoryStep {...props} />}
      {shown === 'pricing' && <PricingStep {...props} />}
      {shown === 'plan' && <PlanStep key={proposal.versions.length} {...props} />}
      {shown === 'review' && <ReviewStep {...props} goTo={go} />}
      {shown === 'salesforce' && <SalesforceStep {...props} />}
    </>
  );
}

// Shown on the working steps so the planner never has to walk every step by hand.
export function SkipToReview({ go }: { go: (step: Step) => void }) {
  return <button onClick={() => go('review')}>Skip to Review</button>;
}

export const startAgain = async (id: string) => {
  const next = await post<ProposalView>(`/proposals/${id}/replan`);
  location.hash = briefUrl(next.id, 'brief');
};
