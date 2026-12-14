// Loads checked-in reference data and persists user records in Supabase (memory only for local demo mode).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { supabaseConfig, supabaseRequest } from './supabase-admin';
import type {
  AllowedLength, ApprovalLogEntry, Approver, AudienceRow, Channel, DiscountLimit,
  InventoryRow, LastYearDeal, Proposal, RateCardRow, SalesforceRecord,
} from './types';

const DATA_DIR = join(process.cwd(), 'data');
const load = <T,>(name: string): T => JSON.parse(readFileSync(join(DATA_DIR, `${name}.json`), 'utf8'));

export const mock = {
  knowledgeBase: load<KnowledgeBase>('knowledge-base'),
  channels: load<Channel[]>('channels'),
  inventory: load<InventoryRow[]>('inventory'),
  rateCard: load<RateCardRow[]>('rate-card'),
  allowedLengths: load<AllowedLength[]>('allowed-lengths'),
  discountLimits: load<DiscountLimit[]>('discount-limits'),
  lastYearDeals: load<LastYearDeal[]>('last-year-deals'),
  audienceData: load<AudienceRow[]>('audience-data'),
  approvers: load<Approver[]>('approvers'),
};

export interface KnowledgeBase {
  timeBands: Record<'peak' | 'slow', { hours: string; reachFactor: number }>;
  terms: Record<string, { meaning: string; tolerancePct?: number; taxPct?: number }>;
  genreAliases: Record<string, string>;
  genreIntensity: Record<string, number>;
  lengthIntensity: Record<string, number>;
  regionGroups: Record<string, string[]>;
  states: string[];
  defaultYearRule: string;
}

type RecordKind = 'proposal' | 'approval' | 'salesforce';
const localRecords: Record<RecordKind, unknown[]> = { proposal: [], approval: [], salesforce: [] };
const listRecords = async <T,>(kind: RecordKind): Promise<T[]> => {
  if (!supabaseConfig().url || !supabaseConfig().key) return localRecords[kind] as T[];
  const rows = await supabaseRequest<{ payload: T }[]>(`app_records?kind=eq.${kind}&select=payload&order=updated_at.asc`);
  return rows.map((row) => row.payload);
};
const saveRecords = async (kind: RecordKind, items: { id: string }[]) => {
  if (!supabaseConfig().url || !supabaseConfig().key) {
    const records = localRecords[kind] as { id: string }[];
    for (const item of items) { const i = records.findIndex((r) => r.id === item.id); if (i >= 0) records[i] = item; else records.push(item); }
    return;
  }
  const updated_at = new Date().toISOString();
  await supabaseRequest('app_records?on_conflict=id', { method: 'POST', body: JSON.stringify(items.map((item) => ({ id: item.id, kind, payload: item, updated_at }))) });
};

export const store = {
  proposals: () => listRecords<Proposal>('proposal'),
  async proposal(id: string) { return (await listRecords<Proposal>('proposal')).find((p) => p.id === id); },
  async saveProposal(proposal: Proposal) {
    proposal.updatedAt = new Date().toISOString();
    await saveRecords('proposal', [proposal]);
  },
  approvals: () => listRecords<ApprovalLogEntry>('approval'),
  async saveApprovals(rows: ApprovalLogEntry[]) { await saveRecords('approval', rows); },
  salesforce: () => listRecords<SalesforceRecord>('salesforce'),
  async saveSalesforce(rows: SalesforceRecord[]) { await saveRecords('salesforce', rows); },
};
