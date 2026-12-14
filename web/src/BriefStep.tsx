import { useState } from 'react';
import { briefUrl, crore, genreName, mediumName, post, termName, type ProposalView, type Step, type StepProps } from './api';
import type { BriefField } from '../../server/types';
import { Flag } from './ui';

type Props = StepProps & { setProposal: (p: ProposalView) => void; goTo: (step: Step) => void };

export function BriefStep({ proposal, setProposal, goTo }: Props) {
  const { brief, status } = proposal;
  const locked = status === 'accepted' || status === 'rejected';
  const [form, setForm] = useState({
    agency: brief.agency ?? '', client: brief.client ?? '', category: brief.category ?? '',
    budgetCr: brief.budget.total ? String(brief.budget.total / 10000000) : '',
    startDate: brief.startDate ?? '', endDate: brief.endDate ?? '', audience: brief.audience ?? '',
    nccs: brief.nccs.join(', '), regions: brief.regions.raw.join(' + '), blockedCategory: brief.separationRule.blockedCategory ?? '',
    rateInstructionType: brief.rateInstruction.type as string,
  });
  const [genres, setGenres] = useState(brief.genres.map((g) => ({ genre: g.genre, sharePct: g.sharePct })));
  const [lengths, setLengths] = useState(brief.adLengths.map((l) => ({ seconds: l.seconds, sharePct: l.sharePct })));
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value });
  const isMissing = (name: string) => brief.missingFields.includes(name);

  const notes = (field: BriefField) => brief.resolutions.filter((r) => r.field === field).map((r) => (
    <span className="kb-note" key={r.term + r.meaning} title={r.meaning}>Interpreted using Knowledge Base: {termName(r.term)}. {r.meaning}.</span>
  ));

  const input = (label: string, key: keyof typeof form, missing: string, opts: { type?: string; note?: BriefField } = {}) => (
    <label className={`field ${isMissing(missing) ? 'missing' : ''}`}>
      {label}{isMissing(missing) && ' (missing from brief)'}
      <input type={opts.type ?? 'text'} value={form[key]} disabled={locked} onChange={set(key)} />
      {opts.note && notes(opts.note)}
    </label>
  );

  const confirm = async (next: 'inventory' | 'review' | 'plan') => {
    setBusy(true);
    setError('');
    try {
      const updated = await post<ProposalView>(`/proposals/${proposal.id}/confirm`, {
        agency: form.agency, client: form.client, category: form.category,
        budgetTotal: Math.round(Number(form.budgetCr) * 10000000),
        startDate: form.startDate, endDate: form.endDate, audience: form.audience,
        nccs: form.nccs.toUpperCase().match(/[A-E]/g) ?? [], regions: form.regions, blockedCategory: form.blockedCategory,
        rateInstructionType: form.rateInstructionType, genres, adLengths: lengths, next,
      });
      setProposal(updated);
      if (location.hash === briefUrl(proposal.id, next)) return;
      goTo(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="row between">
        <p className="sub">Read from {brief.sourceFormat === 'excel' ? 'Excel' : brief.sourceFormat === 'pdf' ? 'PDF' : 'email text'}. Change anything that looks wrong.</p>
        <Flag type="plain">Mapped from source using Planner Copilot rules</Flag>
      </div>
      <p className="notice">When you confirm this brief, Planner Copilot checks its dates, audience, regions and genre mix against Step 1 inventory. Unverified listings stay marked with warnings.</p>
      {brief.missingFields.length > 0 && <p className="banner discount">Missing from the brief: {brief.missingFields.join(', ')}. Fill these in to continue.</p>}
      {status === 'in_review' && <p className="sub">Saving a change here re-runs Inventory, Pricing and Plan, and replaces any manual plan edits.</p>}
      {error && <p className="banner discount" role="alert">{error}</p>}

      <section className="panel">
        <h2>Brief record</h2>
        <div className="form">
          {input('Agency', 'agency', 'agency')}
          {input('Client', 'client', 'client')}
          {input('Category', 'category', 'category')}
          {input('Budget, as stated (₹ crore)', 'budgetCr', 'budget', { type: 'number', note: 'budget' })}
          {input('Start date', 'startDate', 'start date', { type: 'date', note: 'dates' })}
          {input('End date', 'endDate', 'end date', { type: 'date' })}
          {input('Audience', 'audience', 'audience')}
          {input('NCCS', 'nccs', 'NCCS', { note: 'nccs' })}
          {input('Regions', 'regions', 'regions', { note: 'regions' })}
          <label className="field">Target medium
            <input value={mediumName(brief.targetMedium)} disabled />
            <span className="sub">Follows the genres below.</span>
          </label>
          <label className="field">Rate instruction
            <select value={form.rateInstructionType} disabled={locked} onChange={set('rateInstructionType')}>
              <option value="same_as_last_year">Same as last year</option>
              <option value="rate_card">Rate card</option>
            </select>
            {brief.rateInstruction.raw && <span className="sub">Brief says: "{brief.rateInstruction.raw}"</span>}
          </label>
          <label className="field">Separation rule: category kept out of the same break
            <input value={form.blockedCategory} disabled={locked} onChange={set('blockedCategory')} />
            {brief.separationRule.raw && <span className="sub">Brief says: "{brief.separationRule.raw}"</span>}
          </label>
        </div>
        <p className="sub">Media budget after the knowledge base's rules: {crore(brief.budget.mediaBudget)} (allowed {crore(brief.budget.min)} to {crore(brief.budget.max)}).</p>
      </section>

      <section className="panel">
        <h2>Genres</h2>
        <div className="row">
          {genres.map((g, i) => (
            <label className="field" key={g.genre}>{genreName(g.genre)} %
              <input className="small" type="number" min="0" value={g.sharePct} disabled={locked}
                onChange={(e) => setGenres(genres.map((x, n) => (n === i ? { ...x, sharePct: Number(e.target.value) } : x)))} />
            </label>
          ))}
        </div>
        <div className="form">{notes('genres')}</div>
        <h2>Ad lengths</h2>
        <div className="row">
          {lengths.map((l, i) => (
            <label className="field" key={l.seconds}>{l.seconds} sec %
              <input className="small" type="number" min="0" value={l.sharePct} disabled={locked}
                onChange={(e) => setLengths(lengths.map((x, n) => (n === i ? { ...x, sharePct: Number(e.target.value) } : x)))} />
            </label>
          ))}
        </div>
        <div className="form">{notes('adLengths')}</div>
      </section>

      <details className="panel"><summary>Original brief</summary><pre>{brief.rawText}</pre></details>

      {!locked && (
        <div className="row between">
          <label className="check"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I've checked the brief details</label>
          <div className="actions">
            <button className="primary" disabled={!checked || busy} onClick={() => confirm('plan')}>{busy ? 'Working…' : 'Next: build the plan'}</button>
          </div>
        </div>
      )}
    </>
  );
}
