import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Transporter } from 'nodemailer';
import { createMailTransport } from './mail-transport';
import { formatTransactionEmail, type TransactionEmailDelivery } from './transaction-email';

@Injectable()
export class TransactionEmailWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TransactionEmailWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private transport?: Transporter;
  private running = false;

  onModuleInit() {
    const { SUPABASE_URL, SUPABASE_NOTIFICATION_KEY, SMTP_URL, REPORT_EMAIL_FROM, WEB_ORIGIN } = process.env;
    if (!SUPABASE_URL || !SUPABASE_NOTIFICATION_KEY || !SMTP_URL || !REPORT_EMAIL_FROM || !WEB_ORIGIN) {
      this.logger.warn('Transaction emails will remain queued until a delivery worker is configured.');
      return;
    }

    let transport: Transporter;
    try {
      transport = createMailTransport(SMTP_URL);
    } catch {
      this.logger.warn('Transaction email delivery is paused because the SMTP configuration is invalid.');
      return;
    }
    this.transport = transport;
    const client = createClient(SUPABASE_URL, SUPABASE_NOTIFICATION_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const tick = () => void this.deliver(client, transport, REPORT_EMAIL_FROM, WEB_ORIGIN);
    this.timer = setInterval(tick, 2_000);
    this.timer.unref();
    tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.transport?.close();
  }

  private async deliver(client: SupabaseClient, transport: Transporter, from: string, origin: string) {
    if (this.running) return;
    this.running = true;
    try {
      const claim = await client.rpc('claim_transaction_email');
      if (claim.error) {
        this.logger.warn(`Could not claim queued transaction emails (${claim.error.code}).`);
        return;
      }
      const deliveries: TransactionEmailDelivery[] = claim.data;
      await Promise.all(deliveries.map(async delivery => {
        let accepted = false;
        try {
          const message = await transport.sendMail({
            from,
            to: delivery.recipient_email,
            messageId: `<report-${delivery.id}@prudent-monitoring.local>`,
            ...formatTransactionEmail(delivery, origin),
          });
          accepted = (message.accepted?.length ?? 0) > 0;
        } catch {
          this.logger.warn('SMTP did not accept a transaction email. Delivery will be retried.');
        }
        const complete = await client.rpc('complete_report_email', {
          p_id: delivery.id,
          p_claim_token: delivery.claim_token,
          p_delivered: accepted,
        });
        if (complete.error || complete.data !== true) this.logger.warn('Could not record a transaction email delivery result.');
      }));
    } catch {
      this.logger.warn('Transaction email delivery is temporarily unavailable.');
    } finally {
      this.running = false;
    }
  }
}
