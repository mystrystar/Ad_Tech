import { useEffect, useState } from 'react';
import { cap, crore, dateRange, genreName, inr, mediumName, rateLabel, type StepProps } from './api';
import type { PlanLine } from '../../server/types';
import { Flag, SuggestionBar, UnverifiedBanner } from './ui';
import { supabase } from './supabase';

function Split({ title, rows, total }: { title: string; rows: [string, number][]; total: number }) {
  return (
    <div className="split">
      <h2>{title}</h2>
      {rows.map(([name, amount]) => (
        <div className="split-row" key={name}>
          <div className="row between"><span>{name}</span><span>{crore(amount)} · {total ? Math.round((amount / total) * 100) : 0}%</span></div>
          <div className="meter"><i style={{ width: `${total ? (amount / total) * 100 : 0}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

export const sumBy = (lines: PlanLine[], key: (line: PlanLine) => string): [string, number][] => {
  const totals = new Map<string, number>();
  for (const line of lines) totals.set(key(line), (totals.get(key(line)) ?? 0) + line.amount);
  return [...totals.entries()].sort((a, b) => b[1] - a[1]);
};

export function PlanStep({ proposal, run, go, editable }: StepProps) {
  const plan = proposal.plan!;
  const { budget, lines } = plan;
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [rebuildArmed, setRebuildArmed] = useState(false);
  const [inventoryChanged, setInventoryChanged] = useState(false);
  useEffect(() => {
    const client = supabase; if (!client) return;
    const channel = client.channel(`plan-inventory-${proposal.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_listings' }, () => setInventoryChanged(true)).subscribe();
    return () => { void client.removeChannel(channel); };
  }, [proposal.id]);
  const dirty = Object.keys(edits).length > 0;
  const lengthFlags = proposal.flags.filter((f) => f.type === 'ad_length_mismatch');
  const budgetFlags = proposal.flags.filter((f) => f.type === 'budget');

  const lineFlag = (line: PlanLine) => {
    const rule = plan.lengthChecks.find((c) => c.medium === line.medium && c.seconds === line.adLength);
    const anyCheck = plan.lengthChecks.find((c) => c.medium === line.medium)!;
    const allowed = `(allowed: ${anyCheck.minSeconds} to ${anyCheck.maxSeconds} sec)`;
    if (line.adjustedFrom.length) return `${line.adjustedFrom.map((s) => `${s} sec`).join(' and ')} isn't allowed on ${mediumName(line.medium)} ${allowed}. Planned at ${line.adLength} sec.`;
    if (rule && !rule.ok) return `${line.adLength} sec isn't allowed on ${mediumName(line.medium)} ${allowed}.`;
    return null;
  };

  return (
    <>
      <UnverifiedBanner />
      {proposal.inventorySummary?.sampleData && <div className="notice sample-inventory-notice"><b>This plan uses the sample inventory from Step 1.</b> Replace it with your own listings in Check inventory, then rebuild to refresh this plan.</div>}
      {inventoryChanged && <div className="banner rate">Inventory changed after this plan was built. Recheck it against the live inventory.{editable && (rebuildArmed ? <span className="row"><button className="primary" onClick={async () => { await run('/rebuild'); setInventoryChanged(false); setRebuildArmed(false); }}>Confirm rebuild</button><button onClick={() => setRebuildArmed(false)}>Cancel</button></span> : <button onClick={() => proposal.planEdited ? setRebuildArmed(true) : run('/rebuild').then(() => setInventoryChanged(false))}>Rebuild with latest inventory</button>)}</div>}
      <SuggestionBar flags={lengthFlags} run={run} editable={editable} />

      <section className="panel">
        <div className="row between">
          <p>Used <span className="key">{crore(budget.total)}</span> of {crore(budget.target)} media budget</p>
          <Flag type={budget.state === 'within' ? 'ok' : 'discount'}>{budget.state === 'within' ? 'Within budget' : `${cap(budget.state)} budget`}</Flag>
        </div>
        <div className="meter" role="img" aria-label={`Used ${crore(budget.total)} of ${crore(budget.target)}`}>
          <i style={{ width: `${Math.min(100, (budget.total / budget.target) * 100)}%` }} />
        </div>
        <p className="sub">
          Allowed range {crore(budget.min)} to {crore(budget.max)}.
          {' '}Client budget {crore(proposal.brief.budget.total)}{proposal.brief.budget.allIn ? `, which includes ${proposal.brief.budget.taxPct}% GST` : ''}.
        </p>
        {budgetFlags.map((f) => <p className="notice" key={f.key}>{f.message}</p>)}
      </section>

      <section className="panel splits">
        <Split title="By medium" rows={sumBy(lines, (l) => mediumName(l.medium))} total={budget.total} />
        <Split title="By genre" rows={sumBy(lines, (l) => genreName(l.genre))} total={budget.total} />
      </section>

      {lengthFlags.length > 0 && (
        <section className="panel">
          <h2>Ad length mismatches</h2>
          <div className="decisions">
            {lengthFlags.map((f) => (
              <div className="decision length" key={f.key}>
                <p className="title">{f.message}</p>
                {f.status === 'open' && <p className="suggestion"><b>Copilot suggests:</b> {f.recommendation} The plan already uses this.</p>}
                {f.status !== 'open' && <p className="sub">{f.status === 'adjusted' ? `Planned at ${f.nearestSeconds} sec.` : f.status === 'acknowledged' ? 'Kept as the brief asked.' : 'Removed from the plan.'}</p>}
                {editable && (
                  <div className="row">
                    <button className={f.status === 'open' ? 'suggested' : ''} disabled={f.status === 'adjusted'} onClick={() => run('/length', { medium: f.medium, seconds: f.seconds, decision: 'adjust' })}>Plan at {f.nearestSeconds} sec{f.status === 'open' ? ' (suggested)' : ''}</button>
                    <button disabled={f.status === 'acknowledged'} onClick={() => run('/length', { medium: f.medium, seconds: f.seconds, decision: 'keep' })}>Keep {f.seconds} sec</button>
                    <button className="danger" disabled={f.status === 'removed'} onClick={() => run('/length', { medium: f.medium, seconds: f.seconds, decision: 'remove' })}>Remove from plan</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="panel">
        <div className="row between">
          <h2>Plan</h2>
          {editable && <div className="row">
            {dirty && <button className="primary" onClick={() => run('/edit', { lines: Object.entries(edits).map(([id, units]) => ({ id, units })) })}>Save edits</button>}
            {rebuildArmed
              ? <><span className="sub">This replaces manual edits.</span><button className="danger" onClick={() => run('/rebuild')}>Confirm rebuild</button><button onClick={() => setRebuildArmed(false)}>Cancel</button></>
              : proposal.planEdited && <button onClick={() => setRebuildArmed(true)}>Rebuild to fit budget</button>}
          </div>}
        </div>
        <div className="scroll"><table>
          <thead><tr><th>Channel/App</th><th>Dates</th><th>Time band</th><th>Ad length</th><th className="num">Spots or Impressions</th><th className="num">Rate</th><th className="num">Cost</th>{editable && <th />}</tr></thead>
          <tbody>{lines.flatMap((line) => {
            const note = lineFlag(line);
            return [
              <tr key={line.id}>
                <td>{line.channelName}</td><td className="nowrap">{dateRange(line.startDate, line.endDate)}</td><td>{cap(line.timeBand)}</td><td className="nowrap">{line.adLength} sec</td>
                <td className="num nowrap">{editable
                  ? <input className="small" aria-label={`${line.unitType} for ${line.channelName} ${line.timeBand} ${line.adLength} sec`} type="number" min="1" defaultValue={line.units} onChange={(e) => setEdits({ ...edits, [line.id]: Number(e.target.value) })} />
                  : line.units.toLocaleString('en-IN')} {line.unitType === 'spots' ? 'spots' : 'imp'}</td>
                <td className="num nowrap">{rateLabel(line.rate, line.rateUnit)}</td>
                <td className="num nowrap">{inr(line.amount)}</td>
                {editable && <td><button className="danger" onClick={() => run('/edit', { lines: [{ id: line.id, remove: true }] })}>Remove</button></td>}
              </tr>,
              ...(note ? [<tr key={`${line.id}-flag`} className="row-flag"><td colSpan={editable ? 8 : 7}><span className="flag-note">{note}</span></td></tr>] : []),
            ];
          })}</tbody>
          <tfoot><tr><td colSpan={6}>Total, before GST</td><td className="num nowrap">{inr(budget.total)}</td>{editable && <td />}</tr></tfoot>
        </table></div>
      </section>

      {editable && <div className="actions"><button className="primary" onClick={() => go('review')}>Continue to Review</button></div>}
    </>
  );
}
