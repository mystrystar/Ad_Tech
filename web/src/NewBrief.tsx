import { useEffect, useState } from 'react';
import { briefUrl, get, post, uploadBrief, type Proposal } from './api';
import type { Listing } from '../../server/modules/inventory-catalog';

type Mode = 'email' | 'pdf' | 'excel';
const MODES: { key: Mode; label: string; accept?: string; hint?: string }[] = [
  { key: 'email', label: 'Paste email text' },
  { key: 'pdf', label: 'Upload PDF', accept: '.pdf', hint: 'A PDF with readable text, not a scan, up to 10 MB.' },
  { key: 'excel', label: 'Upload Excel', accept: '.xlsx', hint: 'An .xlsx file, up to 10 MB.' },
];

export function NewBrief() {
  const [mode, setMode] = useState<Mode>('email');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inventory, setInventory] = useState<Listing[] | null>(null);
  useEffect(() => { get<{ rows: Listing[] }>('/inventory').then(({ rows }) => setInventory(rows)).catch(() => setInventory([])); }, []);
  const current = MODES.find((m) => m.key === mode)!;

  const submit = async (action: () => Promise<Proposal>) => {
    setBusy(true);
    setError('');
    try {
      location.hash = briefUrl((await action()).id, 'brief');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="head">
        <div><h1>New Brief</h1><p className="sub mt">Upload a brief and see how the copilot read it.</p></div>
        {busy && <span className="sub" role="status">Reading the brief…</span>}
      </div>
      <section className="panel inventory-connection"><div><p className="eyebrow">Step 1 feeds this brief</p><h2>Available inventory</h2><p className="sub">The plan will use these listings and show any inventory warnings alongside its recommendations.</p></div><div className="inventory-connection-stats">{inventory === null ? <span>Loading inventory…</span> : <><b>{inventory.length}</b><span>listings</span><b>{inventory.filter((r) => r.status === 'Ready').length}</b><span>ready</span><b>{inventory.filter((r) => r.status === 'Check first').length}</b><span>check first</span>{inventory.some((r) => r.sample) && <span className="sample-chip">Sample data</span>}</>}</div><a href="#/inventory"><button>Review inventory</button></a></section>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="panel">
        <div className="tabs" role="tablist" aria-label="Brief format">
          {MODES.map((m) => (
            <button key={m.key} role="tab" aria-selected={mode === m.key} onClick={() => { setMode(m.key); setFile(null); }}>{m.label}</button>
          ))}
        </div>
        {mode === 'email' ? (
          <>
            <textarea aria-label="Email text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the agency's email here" />
            <div><button className="primary" disabled={busy || !text.trim()} onClick={() => submit(() => post('/briefs/text', { text }))}>Read this brief</button></div>
          </>
        ) : (
          <>
            <p className="sub">{current.hint}</p>
            <div className="row">
              <input key={mode} aria-label={current.label} type="file" accept={current.accept} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <button className="primary" disabled={busy || !file} onClick={() => submit(() => uploadBrief(file!))}>Read this brief</button>
            </div>
          </>
        )}
      </section>
      <section className="panel">
        <div className="row between">
          <div><h2>Try the sample brief</h2><p className="sub">The same fictional brief in the format you chose above.</p></div>
          <button disabled={busy} onClick={() => submit(() => post(`/briefs/sample/${mode}`))}>Use sample {current.label.replace('Paste ', '').replace('Upload ', '')}</button>
        </div>
      </section>
    </>
  );
}
