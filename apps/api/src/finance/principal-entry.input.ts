import { BadRequestException } from '@nestjs/common';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parsePrincipalEntry(body: unknown, dateField: 'dueOn' | 'paidOn', noteField: 'note' | 'reference') {
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const { id, investorId, amountNaira } = input;
  const entryDate = input[dateField];
  const note = input[noteField];
  if (typeof id !== 'string' || !uuid.test(id) || typeof investorId !== 'string' || !uuid.test(investorId)) {
    throw new BadRequestException('Select an investor funding record.');
  }
  if (typeof amountNaira !== 'string' || !/^\d{1,13}(\.\d{1,2})?$/.test(amountNaira)) {
    throw new BadRequestException('Enter a positive naira amount with up to two decimal places.');
  }
  const [naira, kobo = ''] = amountNaira.split('.');
  const amount = BigInt(naira) * 100n + BigInt(kobo.padEnd(2, '0'));
  if (amount <= 0n) throw new BadRequestException('Principal amount must be greater than zero.');
  const parsed = typeof entryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entryDate)
    ? new Date(`${entryDate}T00:00:00Z`) : new Date(NaN);
  if (typeof entryDate !== 'string' || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== entryDate
      || entryDate.startsWith('0000')) {
    throw new BadRequestException(dateField === 'dueOn' ? 'Enter a valid due date.' : 'Enter a valid payment date.');
  }
  if (note != null && (typeof note !== 'string' || note.trim().length > 120)) {
    throw new BadRequestException('Enter a note or reference of at most 120 characters.');
  }
  return { id, investorId, amountKobo: amount.toString(), entryDate, note: typeof note === 'string' ? note.trim() || null : null };
}
