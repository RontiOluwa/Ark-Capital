import { BadRequestException } from '@nestjs/common';

function nairaToKobo(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^\d{1,13}(\.\d{1,2})?$/.test(value)) {
    throw new BadRequestException(`${label} must be a nonnegative naira amount with up to two decimal places.`);
  }
  const [naira, kobo = ''] = value.split('.');
  return (BigInt(naira) * 100n + BigInt(kobo.padEnd(2, '0'))).toString();
}

export function parseProfitAssumptions(body: unknown) {
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  if (typeof input.quantity !== 'string' || !/^\d{1,9}(\.\d{1,3})?$/.test(input.quantity) || Number(input.quantity) <= 0) {
    throw new BadRequestException('Enter a positive quantity with up to three decimal places.');
  }
  return {
    p_quantity: input.quantity,
    p_price: nairaToKobo(input.price, 'Expected selling price'),
    p_cost: nairaToKobo(input.cost, 'Attributable costs'),
  };
}
