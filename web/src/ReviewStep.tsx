import { useRef, useState } from 'react';
import { briefUrl, cap, crore, dateRange, genreName, mediumName, type Flag as FlagRecord, type Step, type StepProps } from './api';
import { startAgain } from './BriefFlow';
import { sumBy } from './PlanStep';
import { Flag, SuggestionBar } from './ui';

const FLAG_NAMES: Record<string, [string, string]> = {
  unverified_inventory: ['Inventory unverified', 'unverified'],
  rate_conflict: ['Rate conflict', 'rate'],
  discount_breach: ['Discount breach', 'discount'],
  ad_length_mismatch: ['Ad length mismatch', 'length'],
  budget: ['Budget', 'plain'],
};
const STATUS_NAMES: Record<string, string> = {
  info: 'For information', open: 'Your decision', decided: 'Decided', adjusted: 'Planned at the allowed length', acknowledged: 'Kept as asked', removed: 'Removed',
  pending_planner: 'Your approval', pending_second_approver: 'Waiting for second approval', approved: 'Approved', rejected: 'Rejected',
};
const statusTone = (f: FlagRecord) => {
  if (['decided', 'adjusted', 'acknowledged', 'removed', 'approved'].includes(f.status)) return 'ok';
  if (f.status === 'info') return 'plain';
  return f.status === 'rejected' ? 'discount' : 'rate';
};
const EDIT_STEPS: Step[] = ['brief', 'inventory', 'pricing', 'plan'];

export function ReviewStep({ proposal, run, editable, goTo }: StepProps & { goTo: (step: Step) => void }) {
  const { brief, plan, flags, pricing, status, inventorySummary } = proposal;
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  if (!plan) return null;

  const blockers = flags.filter((f) => f.blocking);
  const waiting = blockers.filter((f) => f.status === 'pending_second_approver').length;
  const needsPlanner = blockers.length - waiting;
  const openLengths = flags.filter((f) => f.type === 'ad_length_mismatch' && f.status === 'open').length;
  const fieldsRead = 14 - brief.missingFields.length;
  const conflicts = pricing?.options.filter((o) => o.hasConflict).length ?? 0;

  const editFrom = async (step: Step) => {
    dialog.current?.close();
    await run('/edit-from', { step });
    goTo(step);
  };

  return (
    <>
      {inventorySummary?.sampleData && <div className="notice sample-inventory-notice"><b>Sample data:</b> this proposal and its approvals were built from the Step 1 sample inventory. Add your own inventory and rebuild before sending it as a real offer.</div>}
      {status === 'accepted' && <p className="banner ok">Proposal accepted and recorded. <a href={briefUrl(proposal.id, 'salesforce')}>See the Salesforce record</a>.</p>}
      {status === 'rejected' && (
        <div className="banner discount row between">
          <span>Rejected: {proposal.rejectionReason}</span>
          <button onClick={() => startAgain(proposal.id)}>Start again from this brief</button>
        </div>
      )}

      <section className="panel">
        <h2>Proposal summary</h2>
        <dl className="facts">
          <div><dt>Agency</dt><dd>{brief.agency}</dd></div>
          <div><dt>Client</dt><dd>{brief.client}</dd></div>
          <div><dt>Budget</dt><dd>{crore(brief.budget.total)}{brief.budget.allIn ? ' all in' : ''}</dd></div>
          <div><dt>Total cost, before GST</dt><dd className="key">{crore(plan.budget.total)}</dd></div>
          <div><dt>Dates</dt><dd>{dateRange(brief.startDate, brief.endDate)}</dd></div>
          <div><dt>Medium</dt><dd>{mediumName(brief.targetMedium)}</dd></div>
          <div><dt>Genre split</dt><dd>{sumBy(plan.lines, (l) => genreName(l.genre)).map(([name, amount]) => `${name} ${Math.round((amount / plan.budget.total) * 100)}%`).join(', ')}</dd></div>
        </dl>
      </section>

      <section className="panel">
        <h2>What the copilot did</h2>
        <p className="sub">
          Read {fieldsRead} of 14 brief fields and resolved {brief.resolutions.length} vague terms.
          {' '}Checked {((inventorySummary?.freeCount ?? 0) + (inventorySummary?.blockedCount ?? 0)).toLocaleString('en-IN')} breaks and kept out {(inventorySummary?.blockedCount ?? 0).toLocaleString('en-IN')} that broke the separation rule.
          {' '}Priced {pricing?.options.length ?? 0} channel and time band options, found {conflicts} rate conflicts with a suggestion for each, and built a {plan.lines.length}-line plan.
        </p>
      </section>

      <SuggestionBar flags={flags} run={run} editable={editable} />

      <section className="panel">
        <h2>Open flags</h2>
        <div className="scroll"><table>
          <thead><tr><th>Flag</th><th>Detail</th><th>Status</th></tr></thead>
          <tbody>{flags.map((f) => {
            const [name, tone] = FLAG_NAMES[f.type];
            return (
              <tr key={f.key}>
                <td><Flag type={tone}>{name}</Flag></td>
                <td>{f.message}{f.status === 'open' && f.recommendation ? <div className="sub">Copilot suggests: {f.recommendation}</div> : null}</td>
                <td><Flag type={statusTone(f)}>{STATUS_NAMES[f.status]}</Flag></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </section>

      {editable && (
        <section className="panel">
          {waiting > 0 && <p className="banner rate">Waiting for second approval on {waiting} item(s). <a href="#/approvals">Go to Approvals</a></p>}
          {needsPlanner > 0 && <p className="banner rate">{needsPlanner} item(s) need your decision before you can accept. <a href={briefUrl(proposal.id, 'pricing')}>Go to Pricing</a></p>}
          {openLengths > 0 && blockers.length === 0 && <p className="sub">{openLengths} ad length flag(s) are still open. Accepting keeps the plan as shown.</p>}
          <div className="row">
            <button className="accept" disabled={blockers.length > 0} onClick={() => run('/accept')}>Accept proposal</button>
            <button onClick={() => dialog.current?.showModal()}>Edit</button>
            {!rejecting && <button className="danger" onClick={() => setRejecting(true)}>Reject</button>}
          </div>
          {rejecting && (
            <div className="field">
              <label htmlFor="reject-reason">Reason for rejecting</label>
              <textarea id="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="row">
                <button className="danger" disabled={!reason.trim()} onClick={() => run('/reject', { reason })}>Confirm reject</button>
                <button onClick={() => setRejecting(false)}>Cancel</button>
              </div>
            </div>
          )}
        </section>
      )}

      <details className="panel">
        <summary>Change history</summary>
        <div className="scroll"><table>
          <thead><tr><th>Version</th><th>Change</th><th className="num">Lines</th><th className="num">Total</th><th>When</th></tr></thead>
          <tbody>{[...proposal.versions].reverse().map((v) => (
            <tr key={v.version}><td>v{v.version}</td><td>{v.action}</td><td className="num">{v.lineCount}</td><td className="num">{crore(v.total)}</td><td>{new Date(v.at).toLocaleString()}</td></tr>
          ))}</tbody>
        </table></div>
      </details>

      <dialog ref={dialog} aria-labelledby="edit-title">
        <div className="stack">
          <h2 id="edit-title">Which step do you want to change?</h2>
          <p className="sub">Copilot re-runs the checks from that step onward.{proposal.planEdited ? ' Going back to Brief, Inventory or Pricing replaces your manual plan edits.' : ''}</p>
          <div className="row">{EDIT_STEPS.map((step) => <button key={step} onClick={() => editFrom(step)}>{cap(step)}</button>)}</div>
          <div><button className="link" onClick={() => dialog.current?.close()}>Cancel</button></div>
        </div>
      </dialog>
    </>
  );
}
