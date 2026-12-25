import {
  Body, Controller, Get, Header, Headers, Param, ParseUUIDPipe, Patch, Post,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthService } from '../auth/auth.service';
import { evidenceLimit, MonitoringService, type EvidenceFile } from './monitoring.service';

@Controller('transactions/:transactionId/monitoring')
export class MonitoringController {
  constructor(private readonly auth: AuthService, private readonly monitoring: MonitoringService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Param('transactionId', ParseUUIDPipe) id: string, @Headers('authorization') token?: string) {
    return this.monitoring.list(await this.auth.clientFor(token), id);
  }

  @Post()
  async create(
    @Param('transactionId', ParseUUIDPipe) id: string, @Body() body: unknown,
    @Headers('authorization') token?: string,
  ) {
    return this.monitoring.save(await this.auth.clientFor(token), id, null, body);
  }

  @Patch(':reportId')
  async update(
    @Param('transactionId', ParseUUIDPipe) id: string, @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() body: unknown, @Headers('authorization') token?: string,
  ) {
    return this.monitoring.save(await this.auth.clientFor(token), id, reportId, body);
  }

  @Post(':reportId/actions/:action')
  async advance(
    @Param('transactionId', ParseUUIDPipe) id: string, @Param('reportId', ParseUUIDPipe) reportId: string,
    @Param('action') action: string, @Headers('authorization') token?: string,
  ) {
    return this.monitoring.advance(await this.auth.clientFor(token), id, reportId, action);
  }

  @Post(':reportId/recommendations')
  async recommend(
    @Param('transactionId', ParseUUIDPipe) id: string, @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() body: unknown, @Headers('authorization') token?: string,
  ) {
    return this.monitoring.recommend(await this.auth.clientFor(token), id, reportId, body);
  }

  @Get(':reportId/evidence')
  @Header('Cache-Control', 'private, no-store')
  async evidence(
    @Param('transactionId', ParseUUIDPipe) id: string, @Param('reportId', ParseUUIDPipe) reportId: string,
    @Headers('authorization') token?: string,
  ) {
    return this.monitoring.evidence(await this.auth.clientFor(token), id, reportId);
  }

  @Post(':reportId/evidence')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: evidenceLimit, files: 1, fields: 0 } }))
  async upload(
    @Param('transactionId', ParseUUIDPipe) id: string, @Param('reportId', ParseUUIDPipe) reportId: string,
    @UploadedFile() file?: EvidenceFile, @Headers('authorization') token?: string,
  ) {
    return this.monitoring.upload(await this.auth.clientFor(token), id, reportId, file);
  }

  @Get(':reportId/evidence/:key')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async download(
    @Param('transactionId', ParseUUIDPipe) id: string, @Param('reportId', ParseUUIDPipe) reportId: string,
    @Param('key') key: string, @Headers('authorization') token?: string,
  ) {
    return this.monitoring.download(await this.auth.clientFor(token), id, reportId, key);
  }
}
