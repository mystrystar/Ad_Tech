import type { Approver, Flag, PriceOption, PricingRecord, Proposal, Step, StepState } from '../../server/types';
import { supabase } from './supabase';

export type { Approver, Flag, PriceOption, Proposal, Step };
export type ProposalView = Proposal & { pricing: PricingRecord | null; stepStates: Record<Step, StepState>; suggestedApproverId: string | null };
export type Run = (path: string, body?: unknown) => Promise<void>;
export interface StepProps { proposal: ProposalView; approvers: Approver[]; run: Run; go: (step: Step) => void; editable: boolean }

async function parse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'The server could not complete that request.');
  return body as T;
}

export const apiFetch = async (path: string, init: RequestInit = {}) => {
  const session = await supabase?.auth.getSession();
  const headers = new Headers(init.headers);
  if (session?.data.session?.access_token) headers.set('Authorization', `Bearer ${session.data.session.access_token}`);
  return fetch(`/api${path}`, { ...init, headers });
};
export const get = <T,>(path: string) => apiFetch(path).then((r) => parse<T>(r));
export const post = <T,>(path: string, body: unknown = {}) =>
  apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => parse<T>(r));
export const uploadBrief = <T,>(file: File) => {
  const form = new FormData();
  form.append('file', file);
  return apiFetch('/briefs/file', { method: 'POST', body: form }).then((r) => parse<T>(r));
};

export function inr(value: number | null | undefined) {
  if (value === null || value === undefined) return '-';
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}
export function crore(value: number | null | undefined) {
  if (value === null || value === undefined) return '-';
  return `₹${(value / 10000000).toFixed(2)} cr`;
}
export const rateLabel = (rate: number, unit: string) => (unit === 'per_impression' ? `₹${rate} /imp` : `₹${rate.toLocaleString('en-IN')} /10 sec`);
export const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const termName = (term: string) => (term === 'gec' || term === 'nccs' ? term.toUpperCase() : cap(term));

const DATE = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const formatDate = (iso: string | null | undefined) => (iso ? DATE.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : '-');
export const dateRange = (start: string | null | undefined, end: string | null | undefined) => `${formatDate(start)} to ${formatDate(end)}`;

export const genreName = (genre: string) => (genre === 'OTT' ? 'Digital' : genre);
export const mediumName = (medium: string | null) => ({ linear: 'Linear', ott: 'OTT', both: 'Both' }[medium ?? ''] ?? '-');

export const STEPS: { key: Step; label: string }[] = [
  { key: 'brief', label: 'Brief' }, { key: 'inventory', label: 'Inventory' }, { key: 'pricing', label: 'Pricing' },
  { key: 'plan', label: 'Plan' }, { key: 'review', label: 'Review' }, { key: 'salesforce', label: 'Salesforce' },
];
export const STATE_LABELS: Record<StepState, string> = { not_started: 'Not started', in_progress: 'In progress', needs_attention: 'Needs attention', done: 'Done' };
export const stepLabel = (step: Step) => STEPS.find((s) => s.key === step)!.label;
export const briefUrl = (id: string, step: Step) => `#/briefs/${id}/${step}`;

// Every open item the planner can settle with one click.
export const openSuggestions = (flags: Flag[]) => flags.filter((f) => f.status === 'open' && (f.type === 'rate_conflict' || f.type === 'ad_length_mismatch'));
