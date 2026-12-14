import { useEffect, useState } from 'react';
import { get, termName } from './api';

interface KnowledgeBaseData {
  timeBands: Record<'peak' | 'slow', { hours: string }>;
  terms: Record<string, { meaning: string }>;
}

export function KnowledgeBase() {
  const [kb, setKb] = useState<KnowledgeBaseData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { get<KnowledgeBaseData>('/knowledge-base').then(setKb).catch((e) => setError(e.message)); }, []);

  if (!kb) return error ? <p className="error" role="alert">{error}</p> : <p className="sub">Loading…</p>;
  const terms = Object.entries(kb.terms).filter(([name]) => name !== 'peak' && name !== 'slow');

  return (
    <>
      <div><h1>Knowledge Base</h1><p className="sub mt">What the copilot uses to read vague terms. Read-only for now.</p></div>
      <div className="tiles">
        <section className="panel"><h2>Peak hours</h2><p>{kb.timeBands.peak.hours}</p></section>
        <section className="panel"><h2>Slow hours</h2><p>{kb.timeBands.slow.hours}</p></section>
      </div>
      <section className="panel">
        <h2>Term definitions</h2>
        <div className="scroll"><table>
          <thead><tr><th>Term</th><th>Meaning</th></tr></thead>
          <tbody>{terms.map(([name, term]) => (
            <tr key={name}><td className="nowrap">{termName(name)}</td><td>{term.meaning}</td></tr>
          ))}</tbody>
        </table></div>
      </section>
    </>
  );
}
