import { useEffect, useState } from 'react';
import { briefUrl, crore, dateRange, get, mediumName, stepLabel, type Step } from './api';
import { Flag } from './ui';

interface Brief {
  id: string; status: string; statusLabel: string; currentStep: Step; agency: string | null; client: string | null;
  startDate: string | null; endDate: string | null; budgetTotal: number | null; targetMedium: string | null;
  flags: { unverified: number; rate: number; discount: number; length: number; budget: number };
}
interface DashboardData { summary: { inProgress: number; awaitingAcceptance: number; discountPending: number; openFlags: number }; briefs: Brief[] }
interface InventorySummary { rows: { status: string; sample?: boolean; source_platform?: string }[] }

const STATUS_TONE: Record<string, string> = { Accepted: 'ok', 'Ready to accept': 'ok', 'Needs your decision': 'rate', 'Waiting for second approval': 'rate', Rejected: 'discount' };

export function Dashboard({ mode = 'overview' }: { mode?: 'overview' | 'build' }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [inventory, setInventory] = useState<InventorySummary['rows']>([]);
  useEffect(() => {
    get<DashboardData>('/dashboard').then(setData).catch((e) => setError(e.message));
    get<InventorySummary>('/inventory').then((result) => setInventory(result.rows)).catch(() => setInventory([]));
  }, []);

  if (!data) return error ? <p className="error" role="alert">{error}</p> : <p className="sub">Loading…</p>;
  const { summary, briefs } = data;

  return (
    <>
      <div className="head">
        <div><h1>{mode === 'build' ? 'Build plan' : 'Planner Copilot'}</h1><p className="sub mt">{mode === 'build' ? 'Continue a brief using the current inventory from step 1.' : 'Your briefs, flags and approvals in one place.'}</p></div>
        {mode === 'build' ? <a href="#/approvals"><button className="primary">Next: approve</button></a> : <a href="#/new"><button className="primary">+ New Brief</button></a>}
      </div>

      <div className="tiles">
        <div className="tile"><b>{summary.inProgress}</b><span>Briefs in progress</span></div>
        <div className="tile"><b>{summary.awaitingAcceptance}</b><span>Proposals awaiting acceptance</span></div>
        <div className="tile"><b>{summary.discountPending}</b><span>Discount approvals pending</span></div>
        <div className="tile"><b>{summary.openFlags}</b><span>Open flags</span></div>
      </div>

      <section className="panel inventory-connection"><div><p className="eyebrow">Step 1 powers every plan</p><h2>Inventory available to briefs</h2><p className="sub">Ready listings are used normally; Check first listings carry a warning; blocked listings stay out.</p></div><div className="inventory-connection-stats"><b>{inventory.length}</b><span>listings</span><b>{inventory.filter((row) => row.status === 'Ready').length}</b><span>ready</span><b>{inventory.filter((row) => row.status === 'Check first').length}</b><span>check first</span>{inventory.some((row) => row.sample) && <span className="sample-chip">Sample data</span>}</div><a href="#/inventory"><button>Review inventory</button></a></section>

      <section className="panel">
        <h2>{mode === 'build' ? 'Plans' : 'Briefs'}</h2>
        {briefs.length === 0 ? <p className="sub">No briefs yet. Upload one to get started.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Brief ID</th><th>Agency</th><th>Client</th><th className="num">Budget</th><th>Dates</th><th>Medium</th><th>Current step</th><th>Flags</th><th>Status</th></tr></thead>
            <tbody>{briefs.map((b) => (
              <tr key={b.id}>
                <td className="nowrap"><a className="id" href={briefUrl(b.id, b.currentStep)}>{b.id}</a></td>
                <td>{b.agency ?? '-'}</td><td>{b.client ?? '-'}</td>
                <td className="num nowrap">{crore(b.budgetTotal)}</td>
                <td className="nowrap">{dateRange(b.startDate, b.endDate)}</td>
                <td>{mediumName(b.targetMedium)}</td>
                <td>{stepLabel(b.currentStep)}</td>
                <td><div className="chips">
                  {b.flags.unverified > 0 && <Flag type="unverified">Unverified</Flag>}
                  {b.flags.rate > 0 && <Flag type="rate">{b.flags.rate} rate</Flag>}
                  {b.flags.discount > 0 && <Flag type="discount">{b.flags.discount} discount</Flag>}
                  {b.flags.length > 0 && <Flag type="length">{b.flags.length} length</Flag>}
                  {b.flags.budget > 0 && <Flag type="plain">Budget</Flag>}
                </div></td>
                <td><Flag type={STATUS_TONE[b.statusLabel] ?? 'plain'}>{b.statusLabel}</Flag></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
