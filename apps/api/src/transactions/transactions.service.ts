import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger,
  NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseTransactionPlan, parseTransactionSetup } from './transaction-setup.input';

@Injectable()
export class TransactionsService {
  private readonly logger = new Logger(TransactionsService.name);

  private async isStaff(supabase: SupabaseClient) {
    const { data, error } = await supabase.from('organizations').select('id').eq('kind', 'staff').limit(1);
    if (error) {
      this.logger.error(`Staff permission check failed (${error.code})`);
      throw new ServiceUnavailableException('Unable to verify staff access.');
    }
    return data.length > 0;
  }

  async setupOptions(supabase: SupabaseClient) {
    if (!await this.isStaff(supabase)) return { canCreate: false, organizations: [] };
    const { data, error } = await supabase.from('organizations').select('id, name, kind')
      .in('kind', ['investor', 'investee']).order('name');
    if (error) {
      this.logger.error(`Setup directory load failed (${error.code})`);
      throw new ServiceUnavailableException('Unable to load organizations.');
    }
    return { canCreate: true, organizations: data };
  }

  async create(supabase: SupabaseClient, body: unknown) {
    if (!await this.isStaff(supabase)) throw new ForbiddenException('Only Prudent staff can create transactions.');
    const input = parseTransactionSetup(body);
    const { data, error } = await supabase.rpc('create_transaction_setup_with_plan', input);
    if (!error) return { id: data as string };
    if (error.code === '42501') throw new ForbiddenException('Only Prudent staff can create transactions.');
    if (error.code === '23505') throw new ConflictException('This transaction reference has already been saved. Check the transaction list.');
    if (error.code === '23503') throw new BadRequestException('Select an existing investee and investor.');
    if (error.code.startsWith('22') || error.code === '23514' || error.code === '23502') {
      throw new BadRequestException('Check the transaction details and milestones.');
    }
    this.logger.error(`Transaction setup failed (${error.code})`);
    throw new ServiceUnavailableException('Unable to save the transaction. Please try again.');
  }

  async updatePlan(supabase: SupabaseClient, id: string, body: unknown) {
    if (!await this.isStaff(supabase)) throw new ForbiddenException('Only Prudent staff can edit transactions.');
    // The plan version protects against lost updates from another staff session.
    const { error } = await supabase.rpc('update_transaction_plan', { p_id: id, ...parseTransactionPlan(body) });
    if (!error) return { id };
    if (error.code === '42501') throw new ForbiddenException('Only Prudent staff can edit transactions.');
    if (error.code === 'P0002') throw new NotFoundException('Transaction not found.');
    if (error.code === '55000') throw new ConflictException('Someone changed this plan. Reload the transaction before editing again.');
    if (error.code.startsWith('22') || ['23514', '23502'].includes(error.code)) {
      throw new BadRequestException('Check the transaction dates and milestone details.');
    }
    this.logger.error(`Transaction plan update failed (${error.code})`);
    throw new ServiceUnavailableException('Unable to save the transaction plan.');
  }

  async list(supabase: SupabaseClient) {
    const { data, error } = await supabase.from('transactions').select('id, name, commodity').order('name');
    if (error) {
      this.logger.error(`Transaction list failed (${error.code})`);
      throw new ServiceUnavailableException('Transactions are temporarily unavailable.');
    }
    return data;
  }

  async get(supabase: SupabaseClient, id: string) {
    const { data, error } = await supabase
      .from('transactions')
      .select(`
        id, name, commodity, procurement_target_tonnes, deviation_threshold_pct,
        commercial_activity, planned_start_on, planned_end_on, plan_version, investee_name,
        investee:organizations!transactions_investee_id_investee_kind_fkey(name),
        financings(capital_deployed_kobo, investor:organizations!financings_investor_id_investor_kind_fkey(name)),
        transaction_milestones(id, title, due_date)
      `)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      this.logger.error(`Transaction read failed (${error.code})`);
      throw new ServiceUnavailableException('Transactions are temporarily unavailable.');
    }
    if (!data) throw new NotFoundException('Transaction not found.');
    const progress = await supabase.from('published_milestone_progress')
      .select('milestone_id, status, revision').eq('transaction_id', id);
    if (progress.error) {
      this.logger.error(`Published milestone read failed (${progress.error.code})`);
      throw new ServiceUnavailableException('Milestone progress is temporarily unavailable.');
    }
    const byMilestone = new Map(progress.data.map(row => [row.milestone_id, row]));
    return {
      ...data,
      transaction_milestones: data.transaction_milestones.map(milestone => ({
        ...milestone, progress: byMilestone.get(milestone.id) ?? null,
      })),
    };
  }
}
