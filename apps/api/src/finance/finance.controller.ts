import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, Header, Headers, Logger, NotFoundException, Param, ParseUUIDPipe, Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { parsePrincipalEntry } from './principal-entry.input';

@Controller('transactions/:transactionId/finance')
export class FinanceController {
  private readonly logger = new Logger(FinanceController.name);

  constructor(private readonly auth: AuthService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async read(@Param('transactionId', ParseUUIDPipe) id: string, @Headers('authorization') token?: string) {
    const client = await this.auth.clientFor(token);
    const transaction = await client.from('transactions').select('id').eq('id', id).maybeSingle();
    if (transaction.error) this.unavailable(transaction.error.code);
    if (!transaction.data) throw new NotFoundException('Transaction not found.');
    const [balances, repayments, obligations] = await Promise.all([
      client.from('financing_balances').select('*').eq('transaction_id', id).order('investor_name'),
      client.from('principal_repayments').select('id, investor_id, amount_kobo, paid_on, reference, recorded_at')
        .eq('transaction_id', id).order('paid_on', { ascending: false }).order('recorded_at', { ascending: false }),
      client.from('principal_obligation_status').select('*').eq('transaction_id', id)
        .order('due_on').order('recorded_at').order('id'),
    ]);
    if (balances.error) this.unavailable(balances.error.code);
    if (repayments.error) this.unavailable(repayments.error.code);
    if (obligations.error) this.unavailable(obligations.error.code);
    return { balances: balances.data, repayments: repayments.data, obligations: obligations.data };
  }

  @Post('repayments')
  async record(
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() body: unknown, @Headers('authorization') token?: string,
  ) {
    const client = await this.auth.clientFor(token);
    const entry = parsePrincipalEntry(body, 'paidOn', 'reference');

    // The RPC locks the funding record before validating the outstanding principal.
    const { data, error } = await client.rpc('record_principal_repayment', {
      p_id: entry.id, p_transaction_id: transactionId, p_investor_id: entry.investorId,
      p_amount_kobo: entry.amountKobo, p_paid_on: entry.entryDate, p_reference: entry.note,
    });
    if (!error) return { id: data };
    if (error.code === '42501') throw new ForbiddenException('Only Prudent staff can record repayments.');
    if (error.code === 'P0002') throw new NotFoundException('Funding record not found.');
    if (error.code === '22023') throw new BadRequestException('Check the amount and ensure the payment date is today or earlier.');
    if (error.code === '55000') throw new ConflictException('The repayment exceeds outstanding principal. Refresh the balance and try again.');
    if (error.code === '23505') throw new ConflictException('This repayment reference has already been used for another entry.');
    this.unavailable(error.code);
  }

  @Post('obligations')
  async schedule(
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() body: unknown, @Headers('authorization') token?: string,
  ) {
    const client = await this.auth.clientFor(token);
    const entry = parsePrincipalEntry(body, 'dueOn', 'note');
    const { data, error } = await client.rpc('schedule_principal_obligation', {
      p_id: entry.id, p_transaction_id: transactionId, p_investor_id: entry.investorId,
      p_amount_kobo: entry.amountKobo, p_due_on: entry.entryDate, p_note: entry.note,
    });
    if (!error) return { id: data };
    if (error.code === '42501') throw new ForbiddenException('Only Prudent staff can schedule obligations.');
    if (error.code === 'P0002') throw new NotFoundException('Funding record not found.');
    if (error.code === '22023') throw new BadRequestException('Check the obligation amount and due date.');
    if (error.code === '55000') throw new ConflictException('The scheduled total would exceed the capital deployed for this investor.');
    if (error.code === '23505') throw new ConflictException('This obligation reference has already been used for another entry.');
    this.unavailable(error.code);
  }

  private unavailable(code: string): never {
    this.logger.error(`Finance request failed (${code})`);
    throw new ServiceUnavailableException('Financing information is temporarily unavailable.');
  }
}
