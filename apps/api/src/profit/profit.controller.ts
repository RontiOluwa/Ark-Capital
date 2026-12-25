import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, Headers, NotFoundException, Param, ParseUUIDPipe, Put, ServiceUnavailableException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { parseProfitAssumptions } from './profit.input';

@Controller('transactions/:id/profit-estimate')
export class ProfitController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async read(@Param('id', ParseUUIDPipe) id: string, @Headers('authorization') token?: string) {
    const client = await this.auth.clientFor(token);
    const visible = await client.from('transactions').select('id').eq('id', id).maybeSingle();
    if (visible.error) throw new ServiceUnavailableException('Unable to load the estimate.');
    if (!visible.data) throw new NotFoundException('Transaction not found.');
    // The security-invoker view runs the calculation on assumptions visible to this account.
    const estimate = await client.from('transaction_profit_estimates').select('*').eq('transaction_id', id).maybeSingle();
    if (estimate.error) throw new ServiceUnavailableException('Unable to load the estimate.');
    return { estimate: estimate.data };
  }

  @Put()
  async save(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('authorization') token?: string) {
    const client = await this.auth.clientFor(token);
    const { error } = await client.rpc('save_transaction_profit_assumptions', { p_id: id, ...parseProfitAssumptions(body) });
    if (error?.code === '42501') throw new ForbiddenException('Only Prudent staff can update estimates.');
    if (error?.code === 'P0002') throw new NotFoundException('Transaction not found.');
    if (error?.code === '23514' || error?.code?.startsWith('22')) throw new BadRequestException('Check the estimate assumptions.');
    if (error) throw new ServiceUnavailableException('Unable to save the estimate.');
    return { saved: true };
  }
}
