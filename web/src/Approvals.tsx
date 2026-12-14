import { useCallback, useEffect, useState } from 'react';
import { briefUrl, formatDate, get, post } from './api';
import { Flag } from './ui';

interface Approval {
  id: string; proposalId: string; flagKey: string; channel: string | null; discountPct: number | null; limitPct: number | null;
  plannerDecision: string; secondApprover: string | null; status: string; updatedAt: string;
}
const FILTERS = [
  { key: 'pending_second_approver', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
];

export function Approvals() {
  const [rows, setRows] = useState<Approval[] | null>(null);
  const [filter, setFilter] = useState(FILTERS[0].key);
  const [error, setError] = useState('');
  const refresh = useCallback(() => { get<Approval[]>('/approvals').then(setRows).catch((e) => setError(e.message)); }, []);
  useEffect(refresh, [refresh]);

  const decide = async (row: Approval, decision: 'approved' | 'rejected') => {
    setError('');
    try {
      await post(`/proposals/${row.proposalId}/discount/second`, { flagKey: row.flagKey, decision });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const visible = rows?.filter((r) => r.status === filter) ?? [];
  const countOf = (key: string) => rows?.filter((r) => r.status === key).length ?? 0;

  return (
    <>
      <div><h1>Approvals</h1><p className="sub mt">Every discount breach in one place. Second approvers are simulated: the buttons act as the person named in the row.</p></div>
      {error && <p className="banner discount" role="alert">{error}</p>}
      <section className="panel">
        <div className="tabs" role="tablist" aria-label="Filter approvals">
          {FILTERS.map((f) => <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} ({countOf(f.key)})</button>)}
        </div>
        {!rows ? <p className="sub">Loading…</p> : visible.length === 0 ? <p className="sub">Nothing here right now.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Brief ID</th><th>Channel</th><th className="num">Discount %</th><th className="num">Limit %</th><th>Planner decision</th><th>Second approver</th><th>Status</th><th>Date</th>{filter === 'pending_second_approver' && <th />}</tr></thead>
            <tbody>{visible.map((r) => (
              <tr key={r.id}>
                <td className="nowrap"><a className="id" href={briefUrl(r.proposalId, 'pricing')}>{r.proposalId}</a></td>
                <td>{r.channel}</td><td className="num">{r.discountPct}%</td><td className="num">{r.limitPct}%</td>
                <td>{r.plannerDecision}</td><td>{r.secondApprover}</td>
                <td><Flag type={r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'discount' : 'rate'}>{r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending'}</Flag></td>
                <td className="nowrap">{formatDate(r.updatedAt)}</td>
                {filter === 'pending_second_approver' && <td><div className="row">
                  <button className="accept" onClick={() => decide(r, 'approved')}>Approve</button>
                  <button className="danger" onClick={() => decide(r, 'rejected')}>Reject</button>
                </div></td>}
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
