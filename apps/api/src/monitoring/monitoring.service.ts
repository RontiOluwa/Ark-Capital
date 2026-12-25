import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger,
  NotFoundException, ServiceUnavailableException, StreamableFile,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

export const evidenceLimit = 5 * 1024 * 1024;
export type EvidenceFile = { originalname: string; buffer: Buffer };
const evidenceName = /^[a-f0-9-]{36}--[A-Za-z0-9._-]{1,100}\.(pdf|png|jpg)$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function evidenceType(buffer: Buffer) {
  if (buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) return { extension: 'pdf', mime: 'application/pdf' };
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { extension: 'png', mime: 'image/png' };
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return { extension: 'jpg', mime: 'image/jpeg' };
  throw new BadRequestException('Choose a PDF, PNG, or JPEG file.');
}

@Injectable()
export class MonitoringService {
  private readonly logger = new Logger(MonitoringService.name);

  private failure(error: { code: string }, fallback: string): never {
    switch (error.code) {
      case '42501': throw new ForbiddenException('Only Prudent staff can manage monitoring reports.');
      case 'P0002': throw new NotFoundException('The transaction or report was not found.');
      case '23505': throw new ConflictException('An unfinished revision already exists. Open that revision to continue.');
      case '55000': throw new ConflictException('This report changed. Reload it and check its current status.');
      case '22023':
      case '23502':
      case '23514': throw new BadRequestException('Check the observations and actual procurement quantity.');
      default:
        this.logger.error(`Monitoring request failed (${error.code})`);
        throw new ServiceUnavailableException(fallback);
    }
  }

  private async visibleReport(client: SupabaseClient, transactionId: string, reportId: string) {
    const { data, error } = await client.from('monitoring_reports').select('id, status')
      .eq('id', reportId).eq('transaction_id', transactionId).maybeSingle();
    if (error) this.failure(error, 'Unable to open the monitoring report.');
    if (!data) throw new NotFoundException('Monitoring report not found.');
    return data;
  }

  async list(client: SupabaseClient, transactionId: string) {
    const transaction = await client.from('transactions').select('id').eq('id', transactionId).maybeSingle();
    if (transaction.error) this.failure(transaction.error, 'Unable to load monitoring reports.');
    if (!transaction.data) throw new NotFoundException('Transaction not found.');

    const { data, error } = await client.from('monitoring_reports').select(`
      id, revision, status, observations, actual_tonnes, additional_tonnes, target_tonnes, threshold_pct,
      created_at, verified_at, published_at,
      alerts:monitoring_alerts(shortfall_pct, mitigations:monitoring_mitigations(id, recommendation, mitigation_action, created_at)),
      milestone_progress:monitoring_milestone_progress(milestone_id, milestone_title, due_on, status),
      audit:monitoring_audit_events(id, action, occurred_at)
    `).eq('transaction_id', transactionId).order('revision', { ascending: false })
      .order('occurred_at', { referencedTable: 'audit' });
    if (error) this.failure(error, 'Unable to load monitoring reports.');
    return data;
  }

  async save(client: SupabaseClient, transactionId: string, reportId: string | null, body: unknown) {
    const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const observations = typeof input.observations === 'string' ? input.observations.trim() : '';
    const actual = input.actualTonnes;
    const quantityMode = input.quantityMode ?? 'total';
    if (quantityMode !== 'additional' && quantityMode !== 'total') {
      throw new BadRequestException('Choose additional procurement or cumulative total.');
    }
    if (!observations || observations.length > 4000) {
      throw new BadRequestException('Enter observations of 1–4,000 characters.');
    }
    if (typeof actual !== 'string' || !/^\d{1,9}(\.\d{1,3})?$/.test(actual)) {
      throw new BadRequestException('Enter a nonnegative quantity with up to three decimal places.');
    }
    const milestones = input.milestoneProgress;
    if (milestones !== undefined && (
      !Array.isArray(milestones) || milestones.length > 10 ||
      milestones.some(update => !update || typeof update.id !== 'string' || !uuid.test(update.id)
        || !['not_started', 'in_progress', 'completed'].includes(update.status)) ||
      new Set(milestones.map(update => update.id.toLowerCase())).size !== milestones.length
    )) throw new BadRequestException('Check the milestone progress selections.');

    const { data, error } = await client.rpc('save_monitoring_procurement_draft', {
      p_transaction_id: transactionId, p_report_id: reportId,
      p_observations: observations, p_tonnes: actual, p_is_additional: quantityMode === 'additional', p_milestones: milestones ?? null,
    });
    if (error?.code === '22003') throw new BadRequestException('Additional procurement requires a published total and must stay within the supported quantity range.');
    if (error?.code === '22023') throw new BadRequestException('Check the milestone progress selections.');
    if (error) this.failure(error, 'Unable to save the draft.');
    return { id: data };
  }

  async advance(client: SupabaseClient, transactionId: string, reportId: string, action: string) {
    if (action !== 'verify' && action !== 'publish') throw new BadRequestException('Invalid monitoring action.');
    // PostgreSQL advances the report, generates any alert, and writes its audit event atomically.
    const { data, error } = await client.rpc('advance_monitoring_report', {
      p_transaction_id: transactionId, p_report_id: reportId, p_action: action,
    });
    if (error) this.failure(error, 'Unable to update the report.');
    return { id: data };
  }

  async recommend(client: SupabaseClient, transactionId: string, reportId: string, body: unknown) {
    const report = await this.visibleReport(client, transactionId, reportId);
    if (report.status !== 'published') throw new ConflictException('Recommendations require a published alert.');

    const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const id = input.id;
    const recommendation = typeof input.recommendation === 'string' ? input.recommendation.trim() : '';
    const action = typeof input.mitigationAction === 'string' ? input.mitigationAction.trim() : '';
    if (typeof id !== 'string' || !uuid.test(id)) throw new BadRequestException('Invalid recommendation reference.');
    if (!recommendation || recommendation.length > 2000) {
      throw new BadRequestException('Enter a recommendation of 1–2,000 characters.');
    }
    if ((input.mitigationAction != null && typeof input.mitigationAction !== 'string') || action.length > 2000) {
      throw new BadRequestException('Mitigation action must be text with at most 2,000 characters.');
    }

    const alert = await client.from('monitoring_alerts').select('report_id').eq('report_id', reportId).maybeSingle();
    if (alert.error) this.failure(alert.error, 'Unable to load the procurement alert.');
    if (!alert.data) throw new ConflictException('Recommendations require a published alert.');
    const { error } = await client.from('monitoring_mitigations').insert({
      id, report_id: reportId, recommendation, mitigation_action: action || null,
    });
    if (!error) return { id };
    if (error.code === '42501') throw new ForbiddenException('Only Prudent staff can post recommendations.');
    if (error.code === '55000') throw new ConflictException('A newer report has been published. Recommendations are closed on this alert.');
    if (error.code === '23505') {
      const existing = await client.from('monitoring_mitigations')
        .select('recommendation, mitigation_action').eq('id', id).eq('report_id', reportId).maybeSingle();
      if (existing.error) this.failure(existing.error, 'Unable to confirm the recommendation.');
      if (existing.data?.recommendation === recommendation && existing.data.mitigation_action === (action || null)) return { id };
      throw new ConflictException('This recommendation reference has already been used.');
    }
    this.failure(error, 'Unable to save the recommendation.');
  }

  async evidence(client: SupabaseClient, transactionId: string, reportId: string) {
    await this.visibleReport(client, transactionId, reportId);
    const { data, error } = await client.storage.from('evidence').list(reportId, {
      limit: 100, sortBy: { column: 'created_at', order: 'asc' },
    });
    if (error) throw new ServiceUnavailableException('Unable to load evidence.');
    return data.filter(file => evidenceName.test(file.name)).map(file => ({
      key: file.name,
      name: file.name.slice(38),
    }));
  }

  async upload(client: SupabaseClient, transactionId: string, reportId: string, file?: EvidenceFile) {
    const report = await this.visibleReport(client, transactionId, reportId);
    if (report.status !== 'draft') throw new ConflictException('Evidence can only be added to a draft.');
    if (!file?.buffer?.length || file.buffer.length > evidenceLimit) {
      throw new BadRequestException('Choose an evidence file smaller than or equal to 5 MB.');
    }
    const type = evidenceType(file.buffer);
    const stem = file.originalname.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[._-]+|[._-]+$/g, '').slice(0, 100) || 'evidence';
    // The report ID is the storage-policy boundary; the generated key avoids name collisions.
    const key = `${randomUUID()}--${stem}.${type.extension}`;
    const { error } = await client.storage.from('evidence').upload(`${reportId}/${key}`, file.buffer, {
      contentType: type.mime, upsert: false,
    });
    if (error) {
      this.logger.warn('Evidence upload rejected by storage.');
      throw new ConflictException('The file could not be attached. Check that the report is still a draft and try again.');
    }
    return { key, name: key.slice(38) };
  }

  async download(client: SupabaseClient, transactionId: string, reportId: string, key: string) {
    await this.visibleReport(client, transactionId, reportId);
    if (!evidenceName.test(key)) throw new NotFoundException('Evidence not found.');
    const { data, error } = await client.storage.from('evidence').download(`${reportId}/${key}`);
    if (error) throw new NotFoundException('Evidence not found or unavailable.');
    return new StreamableFile(Buffer.from(await data.arrayBuffer()), {
      type: 'application/octet-stream', disposition: `attachment; filename="${key.slice(38)}"`,
    });
  }
}
