import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Headers, Logger, NotFoundException, Param, ParseUUIDPipe, Patch, Post, ServiceUnavailableException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { optionalText, organizationId, text } from '../transactions/transaction-setup.input';

@Controller('workspace')
export class WorkspaceController {
  private readonly logger = new Logger(WorkspaceController.name);

  constructor(private readonly auth: AuthService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async getWorkspace(@Headers('authorization') authorization?: string) {
    const supabase = await this.auth.clientFor(authorization);
    const memberships = await supabase.from('memberships').select('organization_id');
    if (memberships.error) this.unavailable(memberships.error.code);
    const ids = memberships.data.map(row => row.organization_id);
    if (!ids.length) throw new ForbiddenException('Your account has no workspace membership.');

    const own = await supabase.from('organizations').select('id, name, kind').in('id', ids).order('name');
    if (own.error) this.unavailable(own.error.code);
    const organization = own.data.find(row => row.kind === 'staff')
      ?? own.data.find(row => row.kind === 'investor')
      ?? own.data[0];
    if (!organization) throw new ForbiddenException('Your account has no workspace membership.');

    const finance = organization.kind === 'investor' ? 'financings!inner' : 'financings';
    const transactionsQuery = supabase.from('transactions').select(`
      id, name, commodity, investee_id, investee_name,
      ${finance}(investor_id, capital_deployed_kobo, investor:organizations!financings_investor_id_investor_kind_fkey(name)),
      transaction_milestones(id, title, due_date),
      monitoring_reports(revision, actual_tonnes, monitoring_alerts(shortfall_pct))
    `).eq('monitoring_reports.status', 'published').order('name');
    if (organization.kind === 'investor') transactionsQuery.eq('financings.investor_id', organization.id);
    if (organization.kind === 'investee') transactionsQuery.eq('investee_id', organization.id);

    const balancesQuery = supabase.from('financing_balances').select('*');
    if (organization.kind === 'investor') balancesQuery.eq('investor_id', organization.id);
    if (organization.kind === 'investee') balancesQuery.eq('investee_id', organization.id);

    const [transactions, directory, balances] = await Promise.all([
      transactionsQuery,
      organization.kind === 'staff'
        ? supabase.from('organizations').select('id, name, kind, sector, profile_description, invitation:organization_invitations(email,sent_at,accepted_at,expires_at)').in('kind', ['investor', 'investee']).order('name')
        : Promise.resolve({ data: [], error: null }),
      balancesQuery,
    ]);
    if (transactions.error) this.unavailable(transactions.error.code);
    if (directory.error) this.unavailable(directory.error.code);
    if (balances.error) this.unavailable(balances.error.code);

    return { organization, organizations: directory.data, transactions: transactions.data, balances: balances.data };
  }

  @Post('investees')
  createInvestee(@Body() body: unknown, @Headers('authorization') authorization?: string) {
    return this.saveInvestee(null, body, authorization);
  }

  @Patch('investees/:id')
  updateInvestee(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ) {
    return this.saveInvestee(id, body, authorization);
  }

  private async saveInvestee(id: string | null, body: unknown, authorization?: string) {
    const supabase = await this.auth.clientFor(authorization);
    const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const { data, error } = await supabase.rpc('save_investee_profile', {
      p_id: id ?? organizationId(input.id, 'investee reference'),
      p_create: id === null,
      p_name: text(input.name, 'Business name', 120),
      p_sector: optionalText(input.sector, 'Sector', 120),
      p_description: optionalText(input.description, 'Business description', 2000),
    });
    if (!error) return { id: data as string };
    if (error.code === '42501') throw new ForbiddenException('Only Prudent staff can manage investees.');
    if (error.code === 'P0002') throw new NotFoundException('Investee not found.');
    if (error.code === '23505') throw new ConflictException('This profile reference already exists. Check the investee directory.');
    if (error.code === '22023' || error.code === '23514') throw new BadRequestException('Check the investee profile details.');
    this.unavailable(error.code);
  }

  private unavailable(code: string): never {
    this.logger.error(`Workspace load failed (${code})`);
    throw new ServiceUnavailableException('Unable to load the workspace.');
  }
}
