import { BadRequestException } from '@nestjs/common';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function text(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new BadRequestException(`${label} must be between 1 and ${max} characters.`);
  }
  return value.trim();
}

export function organizationId(value: unknown, label: string) {
  if (typeof value !== 'string' || !uuid.test(value)) {
    throw new BadRequestException(`Select a valid ${label}.`);
  }
  return value;
}

function date(value: unknown, label = 'milestone due date') {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000')) {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value) return value;
  }
  throw new BadRequestException(`Enter a valid ${label}.`);
}

function parseCommercialPlan(input: Record<string, unknown>) {
  const start = input.plannedStartOn == null || input.plannedStartOn === ''
    ? null : date(input.plannedStartOn, 'planned start date');
  const end = input.plannedEndOn == null || input.plannedEndOn === ''
    ? null : date(input.plannedEndOn, 'planned end date');
  if (start && end && end < start) throw new BadRequestException('The planned end date must be on or after the start date.');
  return {
    commercial_activity: optionalText(input.commercialActivity, 'Commercial activity', 2000),
    planned_start_on: start,
    planned_end_on: end,
  };
}

export function parseTransactionSetup(value: unknown) {
  if (!value || typeof value !== 'object') throw new BadRequestException('Enter the transaction details.');
  const input = value as Record<string, unknown>;
  const capital = input.capitalNaira;
  const target = input.targetTonnes;
  const threshold = input.thresholdPct;
  if (typeof capital !== 'string' || !/^\d{1,13}(?:\.\d{1,2})?$/.test(capital) || Number(capital) <= 0) {
    throw new BadRequestException('Deployed capital must be positive, with up to two decimal places.');
  }
  if (typeof target !== 'string' || !/^\d{1,9}(?:\.\d{1,3})?$/.test(target) || Number(target) <= 0) {
    throw new BadRequestException('Procurement target must be positive, with up to three decimal places.');
  }
  if (typeof threshold !== 'string' || !/^\d{1,3}(?:\.\d{1,2})?$/.test(threshold)
    || Number(threshold) <= 0 || Number(threshold) > 100) {
    throw new BadRequestException('Alert threshold must be greater than zero and at most 100%.');
  }
  if (!Array.isArray(input.milestones) || input.milestones.length < 1 || input.milestones.length > 10) {
    throw new BadRequestException('Enter between one and ten milestones.');
  }
  const [whole, fraction = ''] = capital.split('.');
  const capitalKobo = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  const plan = parseCommercialPlan(input);

  return {
    p_id: organizationId(input.id, 'transaction reference'),
    p_name: text(input.name, 'Transaction name', 120),
    p_commodity: text(input.commodity, 'Commodity', 80),
    p_investee_id: organizationId(input.investeeId, 'investee'),
    p_investor_id: organizationId(input.investorId, 'investor'),
    p_capital_kobo: capitalKobo.toString(),
    p_target_tonnes: target,
    p_threshold_pct: threshold,
    p_commercial_activity: plan.commercial_activity,
    p_planned_start_on: plan.planned_start_on,
    p_planned_end_on: plan.planned_end_on,
    p_milestones: input.milestones.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new BadRequestException('Enter each milestone.');
      const milestone = entry as Record<string, unknown>;
      return { title: text(milestone.title, 'Milestone name', 120), due_date: date(milestone.dueDate) };
    }),
  };
}


export function optionalText(value: unknown, label: string, max: number) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  return text(value, label, max);
}

export function parseTransactionPlan(value: unknown) {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const { version, targetTonnes: target, thresholdPct: threshold, milestones } = input;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 2147483647) {
    throw new BadRequestException('Reload the transaction before editing its plan.');
  }
  if (target !== '' && (typeof target !== 'string' || !/^\d{1,9}(?:\.\d{1,3})?$/.test(target) || Number(target) <= 0)) {
    throw new BadRequestException('Procurement target must be positive, with up to three decimal places.');
  }
  if (threshold !== '' && (typeof threshold !== 'string' || !/^\d{1,3}(?:\.\d{1,2})?$/.test(threshold)
    || Number(threshold) <= 0 || Number(threshold) > 100)) {
    throw new BadRequestException('Alert threshold must be greater than zero and at most 100%.');
  }
  if ((target === '') !== (threshold === '')) {
    throw new BadRequestException('Enter both a procurement target and an alert threshold, or leave both blank.');
  }
  if (!Array.isArray(milestones) || milestones.length > 10) {
    throw new BadRequestException('Enter up to ten milestones.');
  }
  return {
    p_version: version,
    p_plan: {
      name: text(input.name, 'Transaction name', 120),
      commodity: text(input.commodity, 'Commodity', 80),
      ...parseCommercialPlan(input),
      procurement_target_tonnes: target || null,
      deviation_threshold_pct: threshold || null,
    },
    p_milestones: milestones.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new BadRequestException('Enter each milestone.');
      const milestone = entry as Record<string, unknown>;
      return {
        id: milestone.id == null ? null : organizationId(milestone.id, 'milestone'),
        title: text(milestone.title, 'Milestone name', 120),
        due_date: date(milestone.dueDate),
      };
    }),
  };
}
