import { useState } from 'react';
import { cap, rateLabel, type Approver, type Flag as FlagRecord, type PriceOption, type Run, type StepProps } from './api';
import { SkipToReview } from './BriefFlow';
import { Flag, SuggestionBar, UnverifiedBanner } from './ui';

const SOURCE_LABELS: Record<string, string> = { rate_card: 'Rate card', last_year: "Last year's rate", limit_cap: 'Rate at the limit', manual: 'Entered rate' };

function RateEntry({ onSave, onCancel }: { onSave: (rate: number) => void; onCancel: () => void }) {
  const [rate, setRate] = useState('');
  return (
    <div className="row">
      <input className="small" type="number" step="any" min="0" aria-label="Enter rate" value={rate} onChange={(e) => setRate(e.target.value)} />
      <button className="primary" disabled={!(Number(rate) > 0)} onClick={() => onSave(Number(rate))}>Save rate</button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  );
}

function RateConflict({ flag, option, run, editable }: { flag: FlagRecord; option: PriceOption; run: Run; editable: boolean }) {
  const [changing, setChanging] = useState(false);
  const [entering, setEntering] = useState(false);
  const decided = flag.status === 'decided';
  const unit = option.rateUnit;
  const decide = (decision: string, rate?: number) => {
    setChanging(false);
    setEntering(false);
    run('/rate', { channelId: option.channelId, timeBand: option.timeBand, decision, rate });
  };
  const place = `${option.channelName} ${option.timeBand}`;
  const suggestion = option.recommendation!;
  const suggestedLabel = suggestion.choice === 'limit_cap' ? `Use ${rateLabel(suggestion.rate, unit)} (suggested)` : "Use last year's rate (suggested)";

  if (decided && !changing) {
    return (
      <div className="row between">
        <span><Flag type="ok">Decided</Flag> {place}: {SOURCE_LABELS[option.rateSource]}, {rateLabel(option.chosenRate, unit)}</span>
        {editable && <button className="link" onClick={() => setChanging(true)}>Change</button>}
      </div>
    );
  }
  return (
    <div className="decision rate">
      <p className="title">Rate card and last year's rate don't match for {place}. Choose which rate to use.</p>
      <p className="sub">Rate card {rateLabel(option.cardRate, unit)}. Last year {rateLabel(option.lastYearRate!, unit)}.</p>
      <p className="suggestion"><b>Copilot suggests {rateLabel(suggestion.rate, unit)}.</b> {suggestion.reason}</p>
      {editable && (entering ? <RateEntry onSave={(rate) => decide('manual', rate)} onCancel={() => setEntering(false)} /> : (
        <div className="row">
          {suggestion.choice === 'limit_cap' && <button className="suggested" onClick={() => decide('limit_cap')}>{suggestedLabel}</button>}
          <button className={suggestion.choice === 'last_year' ? 'suggested' : ''} onClick={() => decide('last_year')}>{suggestion.choice === 'last_year' ? suggestedLabel : "Use last year's rate"}</button>
          <button onClick={() => decide('rate_card')}>Use rate card</button>
          <button onClick={() => setEntering(true)}>Enter rate</button>
        </div>
      ))}
    </div>
  );
}

function DiscountBreach({ flag, approvers, suggestedApproverId, run, editable }: { flag: FlagRecord; approvers: Approver[]; suggestedApproverId: string | null; run: Run; editable: boolean }) {
  const [approving, setApproving] = useState(false);
  const [changing, setChanging] = useState(false);
  const [approver, setApprover] = useState(suggestedApproverId ?? '');
  const place = `${flag.channelName} ${flag.timeBand}`;
  const nameOf = (id?: string | null) => approvers.find((a) => a.id === id)?.name ?? '-';
  const waiting = flag.status === 'pending_second_approver';
  const statusText = waiting ? `Waiting for ${nameOf(flag.secondApproverId)}`
    : flag.status === 'approved' ? `Approved by ${nameOf(flag.secondApproverId)}`
    : flag.status === 'rejected' ? `Rejected by ${nameOf(flag.secondApproverId)}` : null;
  return (
    <div className="decision discount">
      <p className="title">Discount of {flag.discountPct}% is above the limit of {flag.limitPct}% for {place}. Needs your approval and a second approval.</p>
      {statusText && <div><Flag type={flag.status === 'approved' ? 'ok' : flag.status === 'rejected' ? 'discount' : 'rate'}>{statusText}</Flag></div>}
      {editable && flag.status !== 'approved' && (changing
        ? <RateEntry onSave={(rate) => { setChanging(false); run('/rate', { channelId: flag.channelId, timeBand: flag.timeBand, decision: 'manual', rate }); }} onCancel={() => setChanging(false)} />
        : (
          <div className="row">
            {flag.status === 'pending_planner' && !approving && <button className="primary" onClick={() => setApproving(true)}>Approve</button>}
            {flag.status === 'pending_planner' && approving && <>
              <select aria-label="Choose second approver" value={approver} onChange={(e) => setApprover(e.target.value)}>
                <option value="">Choose second approver</option>
                {approvers.map((a) => <option key={a.id} value={a.id}>{a.name}, {a.title}</option>)}
              </select>
              <button className="primary" disabled={!approver} onClick={() => run('/discount/planner', { flagKeys: [flag.key], secondApproverId: approver })}>Send for approval</button>
            </>}
            <button onClick={() => setChanging(true)}>Change rate</button>
          </div>
        ))}
    </div>
  );
}

function statusChip(option: PriceOption, flags: FlagRecord[], approvers: Approver[]) {
  const nameOf = (id?: string | null) => approvers.find((a) => a.id === id)?.name ?? '-';
  const discount = flags.find((f) => f.type === 'discount_breach' && f.channelId === option.channelId && f.timeBand === option.timeBand);
  if (discount?.status === 'pending_second_approver') return <Flag type="rate">Waiting for {nameOf(discount.secondApproverId)}</Flag>;
  if (discount?.status === 'approved') return <Flag type="ok">Approved by {nameOf(discount.secondApproverId)}</Flag>;
  if (discount?.status === 'rejected') return <Flag type="discount">Rejected by {nameOf(discount.secondApproverId)}</Flag>;
  if (discount) return <Flag type="discount">Discount breach</Flag>;
  const conflict = flags.find((f) => f.type === 'rate_conflict' && f.channelId === option.channelId && f.timeBand === option.timeBand);
  if (conflict?.status === 'open') return <Flag type="rate">Rate conflict</Flag>;
  if (conflict) return <Flag type="ok">Decided</Flag>;
  return <Flag type="plain">{option.lastYearRate === null ? 'No deal last year' : 'Matches'}</Flag>;
}

export function PricingStep({ proposal, approvers, run, go, editable }: StepProps) {
  const { flags, pricing, plan } = proposal;
  const options = pricing?.options ?? [];
  const conflicts = flags.filter((f) => f.type === 'rate_conflict');
  const breaches = flags.filter((f) => f.type === 'discount_breach');
  const pendingPlanner = breaches.filter((f) => f.status === 'pending_planner');
  const [bulkApprover, setBulkApprover] = useState(proposal.suggestedApproverId ?? '');
  const optionFor = (f: FlagRecord) => options.find((o) => o.channelId === f.channelId && o.timeBand === f.timeBand)!;
  const lengthsFor = (o: PriceOption) => [...new Set(plan?.lines.filter((l) => l.channelId === o.channelId && l.timeBand === o.timeBand).map((l) => l.adLength))].sort((a, b) => b - a);

  return (
    <>
      <UnverifiedBanner />
      {proposal.inventorySummary?.sampleData && <div className="notice sample-inventory-notice"><b>Sample rates:</b> this pricing uses the default sample inventory from Step 1. Verify live rates before approving.</div>}
      <SuggestionBar flags={flags.filter((f) => f.type === 'rate_conflict')} run={run} editable={editable} />
      {proposal.planEdited && editable && <p className="sub">A rate change rebuilds the plan and replaces your manual plan edits.</p>}

      {breaches.length > 0 && (
        <section className="panel">
          <div className="row between">
            <h2>Discount breaches</h2>
            {editable && pendingPlanner.length > 1 && (
              <div className="row">
                <select aria-label="Second approver for all" value={bulkApprover} onChange={(e) => setBulkApprover(e.target.value)}>
                  <option value="">Choose second approver</option>
                  {approvers.map((a) => <option key={a.id} value={a.id}>{a.name}, {a.title}</option>)}
                </select>
                <button className="primary" disabled={!bulkApprover} onClick={() => run('/discount/planner', { flagKeys: pendingPlanner.map((f) => f.key), secondApproverId: bulkApprover })}>Approve all {pendingPlanner.length} and send</button>
              </div>
            )}
          </div>
          <div className="decisions">
            {breaches.map((f) => <DiscountBreach key={f.key} flag={f} approvers={approvers} suggestedApproverId={proposal.suggestedApproverId} run={run} editable={editable} />)}
          </div>
        </section>
      )}

      {conflicts.length > 0 && (
        <section className="panel">
          <h2>Rate conflicts ({conflicts.filter((f) => f.status === 'open').length} open)</h2>
          <div className="decisions">
            {conflicts.map((f) => <RateConflict key={f.key} flag={f} option={optionFor(f)} run={run} editable={editable} />)}
          </div>
        </section>
      )}

      <section className="panel">
        <h2>Prices</h2>
        <div className="scroll"><table>
          <thead><tr><th>Channel/App</th><th>Time band</th><th>Ad length</th><th className="num">Rate card price</th><th className="num">Last year's rate</th><th className="num">Proposed rate</th><th className="num">Discount %</th><th>Status</th></tr></thead>
          <tbody>{options.map((o) => {
            const planned = lengthsFor(o);
            return (
              <tr key={o.channelId + o.timeBand}>
                <td>{o.channelName}</td><td>{cap(o.timeBand)}</td>
                <td className="nowrap">{planned.length ? planned.map((s) => `${s} sec`).join(', ') : 'Not in plan'}</td>
                <td className="num nowrap">{rateLabel(o.cardRate, o.rateUnit)}</td>
                <td className="num nowrap">{o.lastYearRate === null ? '-' : rateLabel(o.lastYearRate, o.rateUnit)}</td>
                <td className="num nowrap"><b>{rateLabel(o.chosenRate, o.rateUnit)}</b></td>
                <td className="num">{o.discountPct}%</td>
                <td>{statusChip(o, flags, approvers)}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </section>
      {editable && (
        <div className="actions">
          <SkipToReview go={go} />
          <button className="primary" onClick={() => go('plan')}>Continue to Plan</button>
        </div>
      )}
    </>
  );
}
