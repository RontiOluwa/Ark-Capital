import { Controller, Get, Header, Headers, Param, ParseUUIDPipe } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { MarketService } from './market.service';

@Controller('transactions/:transactionId/market-price')
export class MarketController {
  constructor(private readonly auth: AuthService, private readonly market: MarketService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async getPrice(
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Headers('authorization') authorization?: string,
  ) {
    return this.market.forTransaction(await this.auth.clientFor(authorization), transactionId);
  }
}
