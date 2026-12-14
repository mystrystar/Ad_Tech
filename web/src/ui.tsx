import type { ReactNode } from 'react';
import { openSuggestions, type Flag as FlagRecord, type Run } from './api';

export function Flag({ type, children }: { type: string; children: ReactNode }) {
  return <span className={`flag ${type}`}>{children}</span>;
}

export const UnverifiedBanner = () => <p className="banner unverified">Inventory data is unverified. Check before confirming with the agency.</p>;

// The one-click path: settles every open rate conflict and ad length flag the way the copilot suggests.
export function SuggestionBar({ flags, run, editable }: { flags: FlagRecord[]; run: Run; editable: boolean }) {
  const open = openSuggestions(flags);
  if (!editable || !open.length) return null;
  const rates = open.filter((f) => f.type === 'rate_conflict').length;
  const lengths = open.length - rates;
  const parts = [rates && `${rates} rate conflict${rates > 1 ? 's' : ''}`, lengths && `${lengths} ad length flag${lengths > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
  return (
    <div className="copilot">
      <p><b>Copilot has a suggestion for {parts}.</b> The draft plan already uses them, so accepting changes no numbers. Your approval still decides.</p>
      <button className="primary" onClick={() => run('/suggestions')}>Accept all {open.length} suggestions</button>
    </div>
  );
}
