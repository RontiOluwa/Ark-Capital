import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger,
  NotFoundException, OnModuleDestroy, ServiceUnavailableException,
} from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Transporter } from 'nodemailer';
import { createMailTransport } from '../notifications/mail-transport';
import { optionalText, organizationId, text } from '../transactions/transaction-setup.input';
import { invitationAcceptance, invitationEmail } from './invitation.input';

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class InvitationsService implements OnModuleDestroy {
  private readonly logger = new Logger(InvitationsService.name);
  private readonly admin = process.env.SUPABASE_NOTIFICATION_KEY
    ? createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_NOTIFICATION_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      }) : undefined;
  private mail?: Transporter;

  onModuleDestroy() {
    this.mail?.close();
  }

  private async verifyStaff(client: SupabaseClient) {
    const staff = await client.from('organizations').select('id').eq('kind', 'staff').limit(1);
    if (staff.error) throw new ServiceUnavailableException('Unable to verify staff access.');
    if (!staff.data.length) throw new ForbiddenException('Only Prudent staff can invite contacts.');
  }

  async send(client: SupabaseClient, body: unknown, existingId?: string) {
    await this.verifyStaff(client);
    const admin = this.admin;
    const { SMTP_URL, REPORT_EMAIL_FROM, WEB_ORIGIN } = process.env;
    if (!admin || !SMTP_URL || !REPORT_EMAIL_FROM || !WEB_ORIGIN) {
      throw new ServiceUnavailableException('Invitation delivery is unavailable. Check the mail configuration.');
    }
    try {
      this.mail ??= createMailTransport(SMTP_URL);
    } catch {
      throw new ServiceUnavailableException('Invitation delivery is unavailable. Check the mail configuration.');
    }

    const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const id = existingId ?? organizationId(input.id, 'organization reference');
    const previous = await client.from('organization_invitations').select('email,sent_at,accepted_at')
      .eq('organization_id', id).maybeSingle();
    if (previous.error) throw new ServiceUnavailableException('Unable to open the invitation.');
    if (existingId && !previous.data) throw new NotFoundException('Invitation not found.');
    if (previous.data?.accepted_at) throw new ConflictException('This invitation has already been accepted.');

    const email = existingId ? previous.data!.email : invitationEmail(input.email);
    const kind = existingId ? null : input.kind;
    if (!existingId && kind !== 'investor' && kind !== 'investee') {
      throw new BadRequestException('Select an investor or investee account.');
    }
    if (!existingId && previous.data?.email === email && previous.data?.sent_at) return { id, emailSent: true };

    const token = randomBytes(32).toString('base64url');
    const tokenDigest = digest(token);
    const inviteUrl = new URL('/accept-invitation', WEB_ORIGIN);
    // Fragments keep invitation tokens out of the web server's request URLs.
    inviteUrl.hash = token;
    const { error } = await admin.rpc('prepare_organization_invite', {
      p_id: id, p_kind: kind, p_email: email, p_digest: tokenDigest,
      p_name: existingId ? null : text(input.name, 'Organization name', 120),
      p_sector: existingId ? null : optionalText(input.sector, 'Sector', 120),
      p_description: existingId ? null : optionalText(input.description, 'Business description', 2000),
    });
    if (error?.code === '23505') throw new ConflictException('That email or organization already has a record.');
    if (error?.code === '55000') throw new ConflictException('This invitation is already being accepted or belongs to a different recipient.');
    if (error) throw new ServiceUnavailableException('Unable to save the organization invitation.');

    try {
      const message = await this.mail.sendMail({
        from: REPORT_EMAIL_FROM, to: email, subject: 'Set up your Prudent Monitoring account',
        text: `Prudent has invited you to join Prudent Monitoring. Open this link within 48 hours to set your password:\n\n${inviteUrl.href}\n`,
      });
      if (!message.accepted?.length) throw new Error('Invitation recipient rejected.');
      const sent = await admin.from('organization_invitations').update({ sent_at: new Date().toISOString() })
        .eq('organization_id', id).eq('token_digest', tokenDigest);
      if (sent.error) this.logger.warn('Invitation delivered but delivery status could not be recorded.');
      return { id, emailSent: true };
    } catch {
      this.logger.warn('Invitation email delivery failed.');
      return { id, emailSent: false };
    }
  }

  async accept(body: unknown) {
    const { token, password } = invitationAcceptance(body);
    const admin = this.admin;
    if (!admin) throw new ServiceUnavailableException('Account setup is temporarily unavailable.');
    const claimId = randomUUID();
    const claim = await admin.rpc('claim_organization_invite', {
      p_digest: digest(token), p_claim: claimId,
    }).maybeSingle<{ organization_id: string; email: string; auth_user_id: string | null }>();
    if (claim.error) throw new ServiceUnavailableException('Unable to open the invitation.');
    if (!claim.data) throw new BadRequestException('This link has expired, been used, or is being processed. Ask Prudent for a new link if needed.');
    const invitation = claim.data;
    try {
      // A retry may resume an Auth user created by this same invitation before membership was saved.
      const auth = invitation.auth_user_id
        ? await admin.auth.admin.updateUserById(invitation.auth_user_id, { password })
        : await admin.auth.admin.createUser({
            email: invitation.email, password, email_confirm: true,
            app_metadata: { prudent_invitation_id: invitation.organization_id },
          });
      if (auth.error || !auth.data.user) {
        throw new ConflictException('The account could not be activated. Check the password or contact Prudent.');
      }
      const finished = await admin.rpc('complete_organization_invite', { p_claim: claimId, p_user_id: auth.data.user.id });
      if (finished.error || finished.data !== true) throw new ServiceUnavailableException('Unable to finish setting up the account. Try again.');
      return { ready: true };
    } finally {
      await admin.from('organization_invitations').update({ claim_id: null, claimed_until: null })
        .eq('organization_id', invitation.organization_id).eq('claim_id', claimId);
    }
  }
}
