import { BadRequestException } from '@nestjs/common';

export function invitationEmail(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@<>,";:()[\]\\]+@[^\s@<>,";:()[\]\\]+\.[^\s@<>,";:()[\]\\]+$/.test(email)) {
    throw new BadRequestException('Enter a valid contact email address.');
  }
  return email;
}

export function invitationAcceptance(body: unknown) {
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  if (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.token)) {
    throw new BadRequestException('This invitation link is invalid.');
  }
  if (typeof input.password !== 'string' || input.password.length < 12 || Buffer.byteLength(input.password) > 72) {
    throw new BadRequestException('Use a password with at least 12 characters and at most 72 bytes.');
  }
  return { token: input.token, password: input.password };
}
