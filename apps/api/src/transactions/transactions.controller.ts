import { Body, Controller, Get, Header, Headers, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { TransactionsService } from './transactions.service';

@Controller('transactions')
export class TransactionsController {
  constructor(
    private readonly auth: AuthService,
    private readonly transactions: TransactionsService,
  ) {}

  @Get('setup-options')
  @Header('Cache-Control', 'private, no-store')
  async setupOptions(@Headers('authorization') authorization?: string) {
    return this.transactions.setupOptions(await this.auth.clientFor(authorization));
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  async create(@Body() body: unknown, @Headers('authorization') authorization?: string) {
    return this.transactions.create(await this.auth.clientFor(authorization), body);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async listTransactions(@Headers('authorization') authorization?: string) {
    return this.transactions.list(await this.auth.clientFor(authorization));
  }

  @Patch(':id/plan')
  async updatePlan(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ) {
    return this.transactions.updatePlan(await this.auth.clientFor(authorization), id, body);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  async getTransaction(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('authorization') authorization?: string,
  ) {
    return this.transactions.get(await this.auth.clientFor(authorization), id);
  }
}
