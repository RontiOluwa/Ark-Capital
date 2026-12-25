import { createTransport } from 'nodemailer';

export function createMailTransport(address: string) {
  const smtp = new URL(address);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(smtp.hostname);
  if (smtp.protocol !== 'smtp:' && smtp.protocol !== 'smtps:') throw new Error('Invalid SMTP protocol.');
  const secure = smtp.protocol === 'smtps:';
  return createTransport({
    host: smtp.hostname,
    port: smtp.port ? Number(smtp.port) : secure ? 465 : 587,
    secure,
    requireTLS: !local && !secure,
    auth: smtp.username ? {
      user: decodeURIComponent(smtp.username),
      pass: decodeURIComponent(smtp.password),
    } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}
