import { useEffect, useMemo, useState } from 'react';
import type { InventoryAlias, InventorySettings, Listing, UploadProblem, UploadReview } from '../../server/modules/inventory-catalog';
import { apiFetch, get } from './api';
import { supabase } from './supabase';

type Kind = 'All' | 'TV' | 'OTT' | 'CTV' | 'Web' | 'App';
const EDIT_FIELDS = [
  ['source_row_id', 'Source row ID (workbook row_id)'], ['source_platform', 'Source platform'], ['site_or_app', 'Listing name'],
  ['platform', 'Platform'], ['environment', 'Environment'], ['media_type', 'Media type'], ['reach_m', 'Reach (M)'],
  ['floor_cpm_inr', 'Floor CPM (₹)'], ['language', 'Language'], ['category', 'Category'], ['seller', 'Seller'],
  ['deal_id', 'Deal ID'], ['source_url', 'Source URL'], ['last_verified', 'Source date (YYYY-MM-DD)'],
] as const;
const TV_EDIT_FIELDS = [
  ['tv_genre', 'TV genre'], ['tv_date', 'TV slot date'], ['tv_time_band', 'TV time band'], ['tv_break', 'TV break'],
  ['tv_seconds_available', 'Seconds available'], ['tv_booked_advertiser', 'Booked advertiser'], ['tv_booked_category', 'Booked category'],
] as const;
const fieldRequired = (row: Listing, name: string) => {
  const reasons = row.reasons.join(' ').toLowerCase();
  if (['site_or_app', 'platform'].includes(name)) return true;
  if (row.platform !== 'TV' && ['environment', 'media_type', 'language'].includes(name)) return true;
  if (row.platform === 'TV' && ['tv_genre', 'tv_date', 'tv_time_band', 'tv_break', 'tv_seconds_available'].includes(name)) return true;
  if (name === 'reach_m') return row.platform !== 'TV';
  if (name === 'floor_cpm_inr') return row.platform !== 'TV' && /floor_cpm_inr must|cpm is outside/.test(reasons);
  if (name === 'source_row_id') return reasons.includes('missing row_id');
  if (name === 'source_platform') return reasons.includes('source platform is not verified');
  if (name === 'last_verified') return /source date is (missing|malformed)/.test(reasons);
  if (name === 'source_url') return reasons.includes('ads.txt/app-ads.txt was not checked');
  return false;
};
const kindFor = (r: Listing): Kind => r.platform === 'TV' ? 'TV' : r.platform === 'CTV' ? 'CTV' : r.platform === 'Web' ? 'Web' : r.platform === 'App' ? 'App' : 'OTT';
const pretty = (n: number | null) => n == null ? 'Rate card' : `₹${n.toLocaleString('en-IN')} CPM`;

export function InventoryCatalog() {
  const [rows, setRows] = useState<Listing[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [filter, setFilter] = useState<Kind>('All'); const [search, setSearch] = useState(''); const [status, setStatus] = useState('');
  const [language, setLanguage] = useState(''); const [category, setCategory] = useState(''); const [device, setDevice] = useState(''); const [maxFloor, setMaxFloor] = useState('');
  const [state, setState] = useState(''); const [age, setAge] = useState(''); const [gender, setGender] = useState('');
  const [quickSearch, setQuickSearch] = useState('');
  const [settings, setSettings] = useState<InventorySettings>({ reachMaxM: 300, displayCpmMin: 40, displayCpmMax: 120, videoCpmMin: 150, videoCpmMax: 500 }); const [aliases, setAliases] = useState<InventoryAlias[]>([]); const [aliasCanonical, setAliasCanonical] = useState(''); const [aliasName, setAliasName] = useState(''); const [configMessage, setConfigMessage] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null); const [source, setSource] = useState(''); const [review, setReview] = useState<UploadReview | null>(null); const [mode, setMode] = useState<'add' | 'replace'>('add');
  const [edit, setEdit] = useState<Listing | null>(null); const [history, setHistory] = useState<any[]>([]); const [addForm, setAddForm] = useState(false);
  const [blockTarget, setBlockTarget] = useState<Listing | null>(null); const [blockReason, setBlockReason] = useState('');
  const [errorRow, setErrorRow] = useState<Listing | null>(null);
  const [editFocusField, setEditFocusField] = useState(''); const [editValidation, setEditValidation] = useState('');
  const [addPlatform, setAddPlatform] = useState('Web');
  const refresh = async () => { const result = await get<{ rows: Listing[] }>('/inventory'); setRows(result.rows); };
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
    get<{ settings: InventorySettings; aliases: InventoryAlias[] }>('/inventory/config').then((config) => { setSettings(config.settings); setAliases(config.aliases); }).catch((e) => setError(e.message));
    const client = supabase;
    if (!client) return;
    const channel = client.channel('inventory-live').on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_listings' }, () => { refresh().catch((e) => setError(e.message)); }).subscribe();
    return () => { void client.removeChannel(channel); };
  }, []);
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))] as string[];
  const audienceResult = (r: Listing): boolean | null => {
    if (!state && !age && !gender) return true;
    if (!r.audience?.length) return null;
    let profiles = r.audience;
    if (state) {
      profiles = profiles.filter((p) => p.state.toLowerCase() === state.toLowerCase());
      if (!profiles.length) return null;
    }
    for (const [field, value] of [['gender', gender], ['age_band', age]] as const) {
      if (!value) continue;
      if (!profiles.some((p) => p[field])) return null;
      const normalized = value.toLowerCase().replace('-', '–');
      profiles = profiles.filter((p) => p[field].toLowerCase().replace('-', '–') === normalized);
      if (!profiles.length) return false;
    }
    return true;
  };
  const verifiedRank = (value: Listing['status']) => value === 'Ready' ? 0 : value === 'Check first' ? 1 : 2;
  const stateReach = (row: Listing) => row.reach_m == null ? 0 : row.audience?.filter((p) => !state || p.state.toLowerCase() === state.toLowerCase()).reduce((sum, p) => sum + row.reach_m! * p.share_pct / 100, 0) ?? row.reach_m;
  const filtered = useMemo(() => rows.filter((r) => {
    const term = `${r.site_or_app} ${r.platform} ${r.category ?? ''}`.toLowerCase();
    return (filter === 'All' || kindFor(r) === filter) && (!search || term.includes(search.toLowerCase())) && (!status || r.status === status) && (!language || r.language.toLowerCase().includes(language.toLowerCase())) && (!category || r.category?.toLowerCase() === category.toLowerCase()) && (!device || (device === 'mobile' ? ['App', 'Mobile OTT'].includes(r.platform) || r.environment === 'mWeb' : r.platform === device)) && (!maxFloor || r.floor_cpm_inr != null && r.floor_cpm_inr <= Number(maxFloor)) && audienceResult(r) !== false;
  }).sort((a, b) => verifiedRank(a.status) - verifiedRank(b.status) || stateReach(b) - stateReach(a) || (a.floor_cpm_inr ?? Infinity) - (b.floor_cpm_inr ?? Infinity)), [rows, filter, search, status, language, category, device, maxFloor, state, age, gender]);
  const audienceUnconfirmed = filtered.filter((r) => audienceResult(r) === null).length;
  const applyQuickSearch = () => {
    const q=quickSearch.toLowerCase();
    const lang=['hindi','english','marathi','tamil','telugu','kannada','malayalam','bengali','gujarati','punjabi','odia','assamese','urdu'].find((l)=>q.includes(l));
    setLanguage(lang ? lang[0].toUpperCase()+lang.slice(1) : ''); setCategory(/news/.test(q)?'News':''); setDevice(/mobile/.test(q)?'mobile':'');
    const st=['uttar pradesh','bihar','madhya pradesh','rajasthan','delhi','haryana','jharkhand','chhattisgarh','uttarakhand','himachal pradesh','maharashtra'].find((v)=>q.includes(v)); setState(st ? st.split(' ').map((w)=>w[0].toUpperCase()+w.slice(1)).join(' ') : '');
    const g=['women','men','female','male'].find((v)=>q.includes(v)); setGender(g ? (g==='women'||g==='female'?'Women':'Men') : '');
    const a=q.match(/\b\d{1,2}\s*[-–]\s*\d{1,2}\b/); setAge(a ? a[0].replace(/\s/g,'').replace('-', '–') : '');
    const floor=q.match(/(?:under|below|less than)\s*₹?\s*(\d+(?:\.\d+)?)/); setMaxFloor(floor?.[1] ?? '');
  };
  const counts = { ready: rows.filter((r) => r.status === 'Ready').length, check: rows.filter((r) => r.status === 'Check first').length, blocked: rows.filter((r) => r.status === 'Blocked').length };
  const upload = async () => {
    if (!uploadFile || !source.trim()) return;
    setBusy(true); setError('');
    try { const form = new FormData(); form.append('file', uploadFile); form.append('sourcePlatform', source); const res = await apiFetch('/inventory/upload', { method: 'POST', body: form }); const body = await res.json(); if (!res.ok) throw new Error(body.error ?? 'Upload preview failed.'); setReview(body); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const confirmUpload = async () => {
    if (!review) return;
    setBusy(true);
    try { const response = await apiFetch('/inventory/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: review.rows, mode, actor: 'Planner' }) }); const body = await response.json(); if (!response.ok) throw new Error(body.error); setRows(body.rows); setReview(null); setUploadFile(null); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const saveEdit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!edit) return;
    const fd = new FormData(event.currentTarget); const changes: Record<string, unknown> = Object.fromEntries(fd.entries()); const why = String(changes.why || 'Edited inventory row'); delete changes.why;
    if (edit.platform === 'TV') {
      changes.tv = { ...edit.tv, genre: changes.tv_genre, date: changes.tv_date, time_band: changes.tv_time_band, break: changes.tv_break, seconds_available: Number(changes.tv_seconds_available), booked_advertiser: changes.tv_booked_advertiser, booked_category: changes.tv_booked_category };
      for (const field of TV_EDIT_FIELDS) delete changes[field[0]];
    }
    setEditValidation('');
    if (fieldRequired(edit, 'source_platform') && String(changes.source_platform).trim().toLowerCase() === 'manual') { setEditValidation('Enter the actual source platform name; “Manual” cannot verify this row.'); return; }
    try { const res = await apiFetch(`/inventory/${encodeURIComponent(edit.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes, why }) }); const body = await res.json(); if (!res.ok) throw new Error(body.error); setRows(body.rows); setEdit(null); setEditFocusField(''); }
    catch (e) { setError((e as Error).message); }
  };
  const markReady = async (row: Listing) => {
    try { const response = await apiFetch(`/inventory/${encodeURIComponent(row.id)}/confirm`, { method: 'POST' }); const body = await response.json(); if (!response.ok) throw new Error(body.error); setRows(body.rows); }
    catch (e) { setError((e as Error).message); setErrorRow(row); setEditValidation(''); const fields = row.platform === 'TV' ? [...EDIT_FIELDS, ...TV_EDIT_FIELDS] : EDIT_FIELDS; setEditFocusField(fields.find(([name]) => fieldRequired(row, name))?.[0] ?? 'site_or_app'); }
  };
  const blockRow = async (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!blockTarget) return; const response = await apiFetch(`/inventory/${encodeURIComponent(blockTarget.id)}/block`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: blockReason }) }); const body = await response.json(); if (!response.ok) { setError(body.error); return; } setRows(body.rows); setBlockTarget(null); setBlockReason(''); };
  const openEdit = (row: Listing) => { setEdit(row); setEditFocusField(''); setEditValidation(''); };
  const showHistory = async (id: string) => { const list = await get<any[]>(`/inventory/${encodeURIComponent(id)}/history`); setHistory(list); };
  const addOne = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const fd = new FormData(event.currentTarget); const row = Object.fromEntries(fd.entries());
    const isTV = addPlatform === 'TV';
    const listing = { ...row, id: crypto.randomUUID(), source_row_id: String(row.source_row_id ?? '').trim() || null, source_platform: String(row.source_platform ?? '').trim() || 'Manual', last_verified: String(row.last_verified ?? '').trim() || null, sample: false, environment: isTV ? 'TV' : String(row.environment), media_type: isTV ? 'TV' : String(row.media_type), reach_m: isTV ? null : Number(row.reach_m), floor_cpm_inr: isTV ? null : Number(row.floor_cpm_inr), category: isTV ? String(row.tv_genre ?? '') : String(row.category ?? ''), tv: isTV ? { genre: String(row.tv_genre ?? ''), date: String(row.tv_date ?? ''), time_band: String(row.tv_time_band ?? ''), break: String(row.tv_break ?? ''), seconds_available: Number(row.tv_seconds_available), booked_advertiser: String(row.tv_booked_advertiser ?? ''), booked_category: String(row.tv_booked_category ?? '') } : undefined };
    const reason = String(row.why ?? 'Manual listing added');
    for (const key of ['tv_genre','tv_date','tv_time_band','tv_break','tv_seconds_available','tv_booked_advertiser','tv_booked_category','why']) delete (listing as Record<string, unknown>)[key];
    try { const result = await apiFetch('/inventory/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: [listing], mode: 'add', reason }) }); const body = await result.json(); if (!result.ok) throw new Error(body.error); setRows(body.rows); setAddForm(false); }
    catch (e) { setError((e as Error).message); }
  };
  const reset = async () => { setBusy(true); try { const res = await apiFetch('/inventory/reset', { method: 'POST' }); const body = await res.json(); if (!res.ok) throw new Error(body.error); setRows(body.rows); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const saveSettings = async (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); const body = await apiFetch('/inventory/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings }) }).then((r) => r.json()); if (body.error) { setConfigMessage(body.error); return; } setSettings(body.settings); await refresh(); setConfigMessage('Check ranges saved; all inventory checks reran.'); };
  const saveAlias = async (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); const response = await apiFetch('/inventory/aliases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ canonical_name: aliasCanonical, alias: aliasName }) }); const body = await response.json(); if (!response.ok) { setConfigMessage(body.error); return; } setAliases(body.aliases); setAliasCanonical(''); setAliasName(''); await refresh(); setConfigMessage('Alias saved; matching and conflict checks reran.'); };
  const removeAlias = async (id: string) => { const response = await apiFetch(`/inventory/aliases/${encodeURIComponent(id)}`, { method: 'DELETE' }); const body = await response.json(); if (response.ok) { setAliases(body.aliases); await refresh(); } else setConfigMessage(body.error); };

  return <>
    <div className="head"><div><p className="sub">Step 1 of 4</p><h1>Check what you can actually sell</h1><p className="sub mt">{rows.length} listings: {counts.ready} ready, {counts.check} to check, {counts.blocked} blocked.</p></div><a href="#/new"><button className="primary">Next: add a brief</button></a></div>
    <div className="inventory-hint">Ready goes into plans. Check first goes in with a warning. Blocked never goes in. Confirming review records who checked a row; unresolved warnings remain visible.</div>
    {error && <div className="modal-backdrop inventory-error-backdrop"><section className="panel inventory-error-pop" role="alertdialog" aria-modal="true" aria-labelledby="inventory-error-title"><div className="row between"><h2 id="inventory-error-title">Inventory check needs attention</h2><button aria-label="Close error" onClick={() => { setError(''); setErrorRow(null); }}>×</button></div><p>{error}</p>{error.includes('Missing row_id') && <p className="sub"><b>Why:</b> the app assigns an internal ID, while <code>row_id</code> is a separate ID from the source workbook. Edit the listing and enter its source row ID; the app does not invent one for uploaded data.</p>}{error.includes('Cannot') && <p className="sub">Fix the listed data errors before a blocked listing can be reviewed. Warnings such as CPM range, source date, or seller-file status keep a row at Check first even after a person confirms it.</p>}<div className="row">{errorRow && <button className="primary" onClick={() => { setEdit(errorRow); setError(''); setErrorRow(null); }}>Edit this listing</button>}<button onClick={() => { setError(''); setErrorRow(null); }}>Close</button></div></section></div>}
    <section className="panel inventory-add"><div className="row between"><div><h2>Add inventory</h2><p className="sub">{rows.some((r) => r.sample) ? 'Showing sample data. Upload your own to replace it or add listings.' : 'Your inventory is live.'}</p></div><div className="row"><a className="template-link" href="/api/inventory/template" download>Download template</a><label className="upload-field">Upload Excel <input type="file" accept=".xlsx" onChange={(e) => { setUploadFile(e.target.files?.[0] ?? null); setReview(null); }} /></label><label className="field source-field">Source platform<input value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. JioStar" /></label><button disabled={!uploadFile || !source.trim() || busy} className="primary" onClick={upload}>{busy ? 'Checking…' : 'Preview upload'}</button><button onClick={() => setAddForm((v) => !v)}>Add one row</button><details className="format-help"><summary aria-label="Upload format information" title="Upload format">i</summary><div className="help-pop"><b>Workbook format</b><p>Digital: {['row_id','site_or_app','platform','environment','media_type','reach_m','floor_cpm_inr','language'].join(', ')}.</p><p>TV: channel, genre, date, time_band, break, seconds_available, booked_advertiser, booked_category.</p><p>Optional Audience sheet: site_or_app, state, gender, age_band, income_band, share_pct, period, source, date.</p><p>Platforms: Web, App, CTV, Mobile OTT. Media: Display or Video. Languages are comma separated.</p><a href="/api/inventory/template" download>Download template</a></div></details></div></div></section>
    <details className="panel inventory-config"><summary>Check ranges and source aliases</summary><div className="config-columns"><form className="catalog-form" onSubmit={saveSettings}><h2>Editable starting ranges</h2>{Object.entries(settings).filter(([k,v])=>typeof v==='number').map(([key,value])=><label className="field" key={key}>{({reachMaxM:'Reach over (M)',displayCpmMin:'Display CPM minimum (₹)',displayCpmMax:'Display CPM maximum (₹)',videoCpmMin:'Video CPM minimum (₹)',videoCpmMax:'Video CPM maximum (₹)'} as Record<string,string>)[key]}<input type="number" min="1" value={value as number} onChange={(e)=>setSettings({...settings,[key]:Number(e.target.value)})}/></label>)}<button className="primary">Save ranges and rerun checks</button></form><div><h2>Inventory aliases</h2><form className="alias-form" onSubmit={saveAlias}><input placeholder="Canonical name" required value={aliasCanonical} onChange={(e)=>setAliasCanonical(e.target.value)}/><input placeholder="Alternate source name" required value={aliasName} onChange={(e)=>setAliasName(e.target.value)}/><button>Add alias</button></form>{aliases.map((a)=><p key={a.id} className="alias-row">{a.alias} → {a.canonical_name} <button onClick={()=>removeAlias(a.id)}>Remove</button></p>)}</div></div>{configMessage&&<p className="sub">{configMessage}</p>}</details>
    {review && <section className="panel"><div className="row between"><div><h2>Upload preview</h2><p className="sub">{review.rows.length} digital listings · sheets found: {review.sheets.join(', ')}</p></div><label>Save mode <select value={mode} onChange={(e) => setMode(e.target.value as 'add'|'replace')}><option value="add">Add to current</option><option value="replace">Replace current</option></select></label></div><div className="notice">Nothing has been saved. Confirm after reviewing every issue below.</div>{review.problems.length ? <div className="upload-problems"><b>Problems and warnings ({review.problems.length})</b><ul>{review.problems.map((p: UploadProblem, i) => <li key={i}>{p.row ? `Row ${p.row}: ` : ''}{p.message}</li>)}</ul></div> : <p className="flag ok">No issues found.</p>}<div className="scroll"><table><thead><tr><th>Listing</th><th>Platform</th><th>Reach</th><th>Floor</th><th>Language</th><th>Status</th></tr></thead><tbody>{review.rows.map((r) => <tr key={r.id}><td>{r.site_or_app}</td><td>{r.platform}</td><td>{r.reach_m} M</td><td>{pretty(r.floor_cpm_inr)}</td><td>{r.language}</td><td>{r.status}</td></tr>)}</tbody></table></div><div className="row"><button disabled={busy || !review.rows.length} className="primary" onClick={confirmUpload}>Confirm {mode === 'add' ? 'add' : 'replace'}</button><button onClick={() => setReview(null)}>Cancel</button></div></section>}
    {addForm && <section className="panel"><h2>Add one row</h2><form className="catalog-form" onSubmit={addOne}><label className="field">Listing name<input name="site_or_app" required/></label><label className="field">Platform<select value={addPlatform} onChange={(e)=>setAddPlatform(e.target.value)}><option>Web</option><option>App</option><option>CTV</option><option>Mobile OTT</option><option>TV</option></select></label>{addPlatform==='TV'?<><label className="field">Genre<input name="tv_genre" required/></label><label className="field">Date<input name="tv_date" type="date" required/></label><label className="field">Time band<input name="tv_time_band" required/></label><label className="field">Break<input name="tv_break" required/></label><label className="field">Seconds available<input name="tv_seconds_available" type="number" required/></label><label className="field">Booked advertiser<input name="tv_booked_advertiser"/></label><label className="field">Booked category<input name="tv_booked_category"/></label></>:<><label className="field">Environment<select name="environment">{(addPlatform==='Web'?['Web','mWeb']:addPlatform==='App'?['App']:addPlatform==='CTV'?['CTV']:['App, OTT']).map((v)=><option key={v}>{v}</option>)}</select></label><label className="field">Media type<select name="media_type"><option>Display</option><option>Video</option></select></label><label className="field">Monthly reach (M)<input name="reach_m" type="number" min="0" step="any" required/></label><label className="field">Floor CPM (₹)<input name="floor_cpm_inr" type="number" min="0" step="any" required/></label><label className="field">Language<input name="language" required placeholder="Hindi, English"/></label><label className="field">Category<input name="category"/></label></>}<label className="field">Source platform<input name="source_platform" placeholder="Leave blank for Manual"/></label><label className="field">Source row ID<input name="source_row_id" placeholder="Required for a named source platform"/></label><label className="field">Source date<input name="last_verified" type="date"/></label><label className="field">Reason for adding<input name="why" placeholder="Source, confirmation, etc." /></label><button className="primary">Add row and run checks</button></form></section>}
    <div className="inventory-filters"><div className="tabs inventory-tabs">{(['All','TV','OTT','CTV','Web','App'] as Kind[]).map((k)=><button key={k} aria-selected={filter===k} onClick={()=>setFilter(k)}>{k}</button>)}</div><input placeholder="Search listing" value={search} onChange={(e)=>setSearch(e.target.value)}/><select value={status} onChange={(e)=>setStatus(e.target.value)}><option value="">All statuses</option><option>Ready</option><option>Check first</option><option>Blocked</option></select><input placeholder="Language" value={language} onChange={(e)=>setLanguage(e.target.value)}/><select value={category} onChange={(e)=>setCategory(e.target.value)}><option value="">All categories</option>{categories.map((c)=><option key={c}>{c}</option>)}</select><select value={device} onChange={(e)=>setDevice(e.target.value)}><option value="">All devices</option><option value="mobile">Mobile</option><option>Web</option><option>App</option><option>CTV</option><option>Mobile OTT</option></select><input type="number" placeholder="Max floor CPM" value={maxFloor} onChange={(e)=>setMaxFloor(e.target.value)}/><input placeholder="State*" value={state} onChange={(e)=>setState(e.target.value)}/><input placeholder="Age band*" value={age} onChange={(e)=>setAge(e.target.value)}/><input placeholder="Gender*" value={gender} onChange={(e)=>setGender(e.target.value)}/><span className="sub">* Audience filters need verified audience data.</span><div className="quick-search"><input aria-label="Search test brief" placeholder="Try: Hindi news, mobile, Uttar Pradesh, women 25-34, floor under 100" value={quickSearch} onChange={(e)=>setQuickSearch(e.target.value)}/><button onClick={applyQuickSearch}>Apply search</button></div></div>
    {(state||age||gender)&&audienceUnconfirmed>0&&<p className="banner rate">Cannot be confirmed from this data for {audienceUnconfirmed} listing(s). These remain visible without audience-based filtering.</p>}
    <div className="inventory-layout"><section className="panel inventory-table"><div className="scroll"><table><thead><tr><th>Listing</th><th>Type</th><th>Price</th><th>Language or genre</th><th>Status</th><th>Reason / next step</th><th></th></tr></thead><tbody>{filtered.map((r)=><tr key={r.id}><td><button className="link" onClick={()=>showHistory(r.id)}>{r.site_or_app}</button>{r.audience && r.audience.length > 0 && <details><summary>Audience</summary><div className="audience-cell">{r.audience.map((a,i)=><p key={i}>{a.state} · {a.gender} · {a.age_band} · {a.income_band} · {a.share_pct}%<br/>Source: {a.source} · {a.date} · income {a.period.toLowerCase().includes('month')?'monthly':'period unclear'}</p>)}</div></details>}{r.seller_check_status==='checked'&&<details><summary>Seller file</summary><p className="sub">Checked {r.seller_checked_at ? new Date(r.seller_checked_at).toLocaleDateString() : 'date unavailable'}. A listed seller is not proof of a live deal.</p><pre>{(r.seller_lines ?? []).join('\n') || 'No seller lines found.'}</pre></details>}{r.seller_check_status!=='checked'&&!r.sample&&<small>Seller file: not checked.</small>}</td><td>{r.platform==='TV'?'TV':r.platform}</td><td>{pretty(r.floor_cpm_inr)}</td><td>{r.language || r.category}{r.source_platform&&<small className="source-note">Source: {r.source_platform} · verified {r.last_verified ?? 'date missing'} · confirmed by {r.confirmed_by ?? 'nobody yet'}</small>}</td><td><span className={`status-pill ${r.status.toLowerCase().replaceAll(' ','-')}`}>{r.status}</span></td><td>{r.reasons.map((reason,i)=><small className="list-reason" key={i}>• {reason}</small>)}<small>{r.next_step}</small></td><td><button onClick={()=>openEdit(r)}>Edit</button>{r.status==='Check first'&&!r.confirmed_by&&<button onClick={()=>markReady(r)}>Confirm review</button>}{r.status!=='Blocked'&&<button onClick={()=>{setBlockTarget(r);setBlockReason('');}}>Block it</button>}</td></tr>)}</tbody></table></div><div className="row between sub"><span>{filtered.length} listings · ordered by verified status, reach, then floor</span><button onClick={reset} disabled={busy}>Reset to sample data</button></div></section><aside className="panel inventory-detail"><h2>{history.length ? 'Change history' : 'Inventory guidance'}</h2>{history.length ? history.map((h)=><p key={h.id} className="history-item">{h.who} · {new Date(h.at ?? h.created_at).toLocaleString()}<br/>{h.why}<details><summary>Values</summary><pre>{JSON.stringify({ old: h.old_value, new: h.new_value }, null, 2)}</pre></details></p>) : <><b>What is wrong or unproven</b><p className="sub">Select a row to see all checks and its next step.</p><b>Next step</b><p className="sub">Upload verified source data, resolve warnings, and confirm each listing before planning.</p></>}</aside></div>
    {edit && <div className="modal-backdrop"><form className="panel edit-listing" onSubmit={saveEdit}>
      <div className="row between"><h2>Edit {edit.site_or_app}</h2><button type="button" onClick={()=>setEdit(null)}>Close</button></div>
      <p className="sub">Internal listing ID: <code>{edit.id}</code>. Source row ID is separate and comes from your workbook.</p>
      {edit.reasons.length > 0 && <div className="edit-issues" role="status"><b>Checks to resolve or review</b><ul>{edit.reasons.map((reason, i)=><li key={i}>{reason}</li>)}</ul></div>}
      {(edit.platform === 'TV' ? [...EDIT_FIELDS, ...TV_EDIT_FIELDS] : EDIT_FIELDS).map(([name,label]) => { const numeric = name === 'reach_m' || name === 'floor_cpm_inr' || name === 'tv_seconds_available'; const floorRange = edit.media_type === 'Video' ? [settings.videoCpmMin, settings.videoCpmMax] : [settings.displayCpmMin, settings.displayCpmMax]; const pattern = name === 'platform' ? 'Web|App|CTV|Mobile OTT|TV' : name === 'media_type' ? 'Display|Video|TV' : name === 'environment' ? (edit.platform === 'Web' ? 'Web|mWeb' : edit.platform === 'App' ? 'App' : edit.platform === 'CTV' ? 'CTV' : edit.platform === 'TV' ? 'TV' : 'App, OTT') : undefined; const tvField = name.startsWith('tv_') ? name.slice(3) : ''; return <label className="field" key={name}>{label}{fieldRequired(edit, name) && <b className="required-mark"> · required</b>}<input name={name} type={name === 'last_verified' || name === 'tv_date' ? 'date' : numeric ? 'number' : 'text'} pattern={pattern} step={numeric ? 'any' : undefined} min={name === 'reach_m' ? '0' : name === 'floor_cpm_inr' ? floorRange[0] : name === 'tv_seconds_available' ? '1' : undefined} max={name === 'floor_cpm_inr' ? floorRange[1] : undefined} required={fieldRequired(edit, name)} autoFocus={editFocusField === name} defaultValue={tvField ? (edit.tv as any)?.[tvField] ?? '' : (edit as any)[name] ?? ''}/></label>; })}
      <label className="field">Why changed<input name="why" required placeholder="Reason for this edit"/></label>
      {editValidation && <p className="field-error" role="alert">{editValidation}</p>}
      <button className="primary">Save and rerun all checks</button>
    </form></div>}
    {blockTarget && <div className="modal-backdrop"><form className="panel edit-listing block-listing" onSubmit={blockRow}><div className="row between"><h2>Block {blockTarget.site_or_app}</h2><button type="button" onClick={()=>setBlockTarget(null)}>Close</button></div><p>Blocked listings never go into plans.</p><label className="field">Reason this listing is unsellable<textarea required value={blockReason} onChange={(e)=>setBlockReason(e.target.value)}/></label><button className="danger">Confirm block</button></form></div>}
  </>;
}
