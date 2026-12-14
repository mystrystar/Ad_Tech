import { useEffect, useState } from 'react';
import { cap, formatDate, get, type StepProps } from './api';
import { SkipToReview } from './BriefFlow';
import { Flag, UnverifiedBanner } from './ui';

interface Row { id: string; channelName: string; medium: 'linear' | 'ott'; date: string; timeBand: string; break: string; available: number; blockedCategory: string | null }
interface Data { rows: Row[]; excludedChannels: { channelId: string; name: string; reason: string }[]; sampleData: boolean }
const PAGE_SIZE = 50;

export function InventoryStep({ proposal, go, editable }: StepProps) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const target = proposal.brief.targetMedium;
  const tabs = (target === 'both' ? ['linear', 'ott'] : [target ?? 'linear']) as ('linear' | 'ott')[];
  const [tab, setTab] = useState(tabs[0]);
  const [channel, setChannel] = useState('');
  const [check, setCheck] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => { get<Data>(`/proposals/${proposal.id}/inventory`).then(setData).catch((e) => setError(e.message)); }, [proposal.id, proposal.versions.length]);

  if (!data) return error ? <p className="error" role="alert">{error}</p> : <p className="sub">Loading…</p>;

  const inTab = data.rows.filter((r) => r.medium === tab);
  const channels = [...new Set(inTab.map((r) => r.channelName))];
  const rows = inTab.filter((r) => (!channel || r.channelName === channel) && (!check || (check === 'blocked') === Boolean(r.blockedCategory)));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const blocked = inTab.filter((r) => r.blockedCategory).length;
  const resetTo = (apply: () => void) => { apply(); setPage(0); };

  return (
    <>
      <UnverifiedBanner />
      {data.sampleData && <div className="notice sample-inventory-notice"><b>Sample inventory is active.</b> These are the same sample listings shown in Step 1, with demo TV breaks. Add or upload your inventory there to use it here.</div>}
      <section className="panel">
        <p className="sub">
          Copilot checked {inTab.length.toLocaleString('en-IN')} breaks: {(inTab.length - blocked).toLocaleString('en-IN')} clear and {blocked.toLocaleString('en-IN')} blocked by the separation rule.
          {data.excludedChannels.map((c) => ` ${c.name} left out: ${c.reason.toLowerCase()}.`).join('')}
        </p>
        {tabs.length > 1 && (
          <div className="tabs" role="tablist" aria-label="Medium">
            {tabs.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => resetTo(() => { setTab(t); setChannel(''); })}>{t === 'ott' ? 'OTT' : 'Linear'}</button>)}
          </div>
        )}
        <div className="row">
          <select aria-label="Channel filter" value={channel} onChange={(e) => resetTo(() => setChannel(e.target.value))}>
            <option value="">All channels</option>
            {channels.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select aria-label="Separation rule filter" value={check} onChange={(e) => resetTo(() => setCheck(e.target.value))}>
            <option value="">Clear and blocked</option>
            <option value="clear">Clear only</option>
            <option value="blocked">Blocked only</option>
          </select>
        </div>
        <div className="scroll"><table>
          <thead><tr><th>Channel/App</th><th>Date</th><th>Time band</th><th>Break</th><th className="num">{tab === 'ott' ? 'Impressions available' : 'Seconds available'}</th><th>Separation rule check</th></tr></thead>
          <tbody>{visible.map((r) => (
            <tr key={r.id}>
              <td>{r.channelName}</td><td className="nowrap">{formatDate(r.date)}</td><td>{cap(r.timeBand)}</td><td>{r.break}</td>
              <td className="num">{r.available.toLocaleString('en-IN')}</td>
              <td>{r.blockedCategory ? <Flag type="discount">Blocked: competing {r.blockedCategory} in this break</Flag> : <Flag type="ok">Clear</Flag>}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <div className="row between">
          <span className="sub">{rows.length.toLocaleString('en-IN')} rows · page {page + 1} of {pages}</span>
          <div className="row">
            <button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
            <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </div>
      </section>
      {editable && (
        <div className="actions">
          <SkipToReview go={go} />
          <button className="primary" onClick={() => go('pricing')}>Continue to Pricing</button>
        </div>
      )}
    </>
  );
}
