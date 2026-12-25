export const apiUrl = process.env.NEXT_PUBLIC_API_URL;

export type Organization = {
  id: string; name: string; kind: 'investor' | 'investee'; sector?: string | null; profile_description?: string | null;
  invitation?: { email: string; sent_at: string | null; accepted_at: string | null; expires_at: string } | null;
};
export const milestoneStatusLabel = { not_started: 'Not started', in_progress: 'In progress', completed: 'Completed' };
export type MilestoneStatus = keyof typeof milestoneStatusLabel;
export type Milestone = {
  id: string; title: string; due_date: string; progress?: { status: MilestoneStatus; revision: number } | null;
};
export type SetupOptions = { canCreate: boolean; organizations: Organization[] };
export type Workspace = {
  organization: { id: string; name: string; kind: 'staff' | Organization['kind'] };
  organizations: Organization[];
  transactions: WorkspaceTransaction[];
  balances: FinancingBalance[];
};
export type FinancingBalance = {
  transaction_id: string;
  investor_id: string;
  investor_name: string;
  deployed_kobo: string;
  repaid_kobo: string;
  outstanding_kobo: string;
};
type NamedFinancing = { investor: { name: string } | null };

export function visibleInvestorNames(financings: NamedFinancing[] = []) {
  return financings.flatMap(({ investor }) => investor ? [investor.name] : []).join(', ');
}

export type WorkspaceTransaction = {
  id: string;
  name: string;
  commodity: string;
  investee_id: string;
  investee_name: string | null;
  financings: (NamedFinancing & { investor_id: string; capital_deployed_kobo: number })[];
  transaction_milestones: { id: string; title: string; due_date: string }[];
  monitoring_reports: { revision: number; actual_tonnes: number; monitoring_alerts: { shortfall_pct: number } | null }[];
};
export type Transaction = {
  id: string;
  name: string;
  commodity: string;
  procurement_target_tonnes?: number | null;
  deviation_threshold_pct?: number | null;
  investee?: { name: string } | null;
  investee_name: string | null;
  financings?: (NamedFinancing & { capital_deployed_kobo: number })[];
  commercial_activity: string | null;
  planned_start_on: string | null;
  planned_end_on: string | null;
  plan_version: number;
  transaction_milestones: Milestone[];
};

export async function transactionApi(path: string, token: string, options?: RequestInit) {
  return fetch(`${apiUrl}${path}`, {
    ...options,
    headers: { ...options?.headers, Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
}
