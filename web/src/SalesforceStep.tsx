import { useEffect, useState } from 'react';
import { cap, dateRange, get, inr, rateLabel, type StepProps } from './api';
import type { SalesforceRecord } from '../../server/types';
import { Flag } from './ui';

export function SalesforceStep({ proposal }: StepProps) {
  const [records, setRecords] = useState<SalesforceRecord[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { get<SalesforceRecord[]>('/salesforce').then(setRecords).catch((e) => setError(e.message)); }, []);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!records) return <p className="sub">Loading…</p>;
  const record = records.find((r) => r.id === proposal.salesforceRecordId);
  if (!record) return <p className="sub">Nothing is written to Salesforce until you accept the proposal.</p>;

  return (
    <>
      <div><Flag type="plain">Mock Salesforce record</Flag></div>
      <p className="banner ok">Proposal accepted and recorded.</p>
      <section className="panel">
        <dl className="facts">
          <div><dt>Opportunity name</dt><dd>{record.opportunityName}</dd></div>
          <div><dt>Agency</dt><dd>{record.agency}</dd></div>
          <div><dt>Client</dt><dd>{record.client}</dd></div>
          <div><dt>Amount</dt><dd className="key">{inr(record.amount)}</dd></div>
          <div><dt>Dates</dt><dd>{dateRange(record.startDate, record.endDate)}</dd></div>
          <div><dt>Status</dt><dd>{record.status}</dd></div>
        </dl>
      </section>
      <section className="panel">
        <h2>Line items</h2>
        <div className="scroll"><table>
          <thead><tr><th>Channel/App</th><th>Time band</th><th>Length</th><th className="num">Spots/Impressions</th><th className="num">Rate</th></tr></thead>
          <tbody>{record.lineItems.map((item, i) => (
            <tr key={i}>
              <td>{item.channel}</td><td>{cap(item.timeBand)}</td><td>{item.lengthSeconds} sec</td>
              <td className="num">{item.units.toLocaleString('en-IN')} {item.unitType === 'spots' ? 'spots' : 'imp'}</td>
              <td className="num">{rateLabel(item.rate, item.rateUnit)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
    </>
  );
}
