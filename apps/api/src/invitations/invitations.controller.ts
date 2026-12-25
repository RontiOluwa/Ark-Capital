import { Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { InvitationsService } from './invitations.service';

@Controller('invitations')
export class InvitationsController {
  constructor(private readonly auth: AuthService, private readonly invitations: InvitationsService) {}

  @Post()
  async invite(@Body() body: unknown, @Headers('authorization') token?: string) {
    return this.invitations.send(await this.auth.clientFor(token), body);
  }

  @Post(':id/resend')
  async resend(@Param('id', ParseUUIDPipe) id: string, @Headers('authorization') token?: string) {
    return this.invitations.send(await this.auth.clientFor(token), null, id);
  }

  @Post('accept')
  @HttpCode(200)
  accept(@Body() body: unknown) {
    return this.invitations.accept(body);
  }
}
