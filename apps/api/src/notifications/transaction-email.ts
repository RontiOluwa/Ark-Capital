type EventKind = 'report_published' | 'transaction_created' | 'payment_scheduled' | 'payment_recorded';
type Payload = {
  transaction_name: string;
  commodity: string;
  investee: string;
  investor?: string;
  capital_kobo?: string;
  activity?: string;
  start_on?: string;
  end_on?: string;
  target_tonnes?: string;
  threshold_pct?: string;
  milestones?: { title: string; due_on: string }[];
  revision?: number;
  actual_tonnes?: string;
  additional_tonnes?: string;
  shortfall_pct?: string;
  alert_pct?: string;
  observations?: string;
  amount_kobo?: string;
  due_on?: string;
  note?: string;
  remaining_kobo?: string;
  paid_on?: string;
  reference?: string;
  repaid_kobo?: string;
  outstanding_kobo?: string;
};

export type TransactionEmailDelivery = {
  id: string;
  claim_token: string;
  recipient_email: string;
  transaction_id: string;
  event_kind: EventKind;
  payload: Payload;
};

const dateFormat = new Intl.DateTimeFormat('en-NG', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const numberFormat = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 3 });

function formatDate(value: string) {
  return dateFormat.format(new Date(value));
}

function money(kobo: string) {
  const amount = BigInt(kobo);
  return `₦${(amount / 100n).toLocaleString('en-NG')}.${String(amount % 100n).padStart(2, '0')}`;
}

function number(value: string) {
  return numberFormat.format(Number(value));
}

export function formatTransactionEmail(delivery: TransactionEmailDelivery, origin: string) {
  const { event_kind: kind, payload: p } = delivery;
  const context = [
    `Transaction: ${p.transaction_name}`,
    `Commodity: ${p.commodity}`,
    `Investee: ${p.investee}`,
    ...(p.investor ? [`Investor: ${p.investor}`] : []),
  ];
  const link = new URL(`/transactions/${delivery.transaction_id}`, origin);
  const build = (subject: string, intro: string, details: string[]) => ({
    subject,
    text: [intro, '', ...context, '', ...details, '', 'Sign in to view the transaction:', link.href].join('\n') + '\n',
  });

  switch (kind) {
    case 'report_published': {
      link.hash = 'monitoring-heading';
      const target = p.target_tonnes == null ? undefined : `Procurement target: ${number(p.target_tonnes)} tonnes`;
      const threshold = p.threshold_pct == null ? undefined : `Alert threshold: ${number(p.threshold_pct)}%`;
      const shortfall = p.shortfall_pct != null && Number(p.shortfall_pct) > 0
        ? `Procurement shortfall: ${number(p.shortfall_pct)}%` : undefined;
      const alert = p.alert_pct != null
        ? `Risk alert: ${number(p.alert_pct)}% procurement shortfall meets or exceeds the configured threshold.`
        : 'Risk alert: No procurement shortfall alert was raised for this revision.';
      const details = [
        `Report revision: ${p.revision}`,
        target,
        `Verified procurement: ${number(p.actual_tonnes!)} tonnes`,
        p.additional_tonnes == null ? undefined : `Additional procurement this revision: ${number(p.additional_tonnes)} tonnes`,
        shortfall,
        threshold,
        alert,
        p.observations && `\nPublished findings:\n${p.observations}`,
      ].filter((line): line is string => Boolean(line));
      return build('Prudent Monitoring report published', 'Prudent has published a verified monitoring report.', details);
    }
    case 'transaction_created':
      return build('Prudent Monitoring transaction created', 'Prudent has created a transaction and linked your organization.', [
        `Capital deployed: ${money(p.capital_kobo!)}`,
        ...(p.target_tonnes == null ? [] : [`Procurement target: ${number(p.target_tonnes)} tonnes`]),
        ...(p.threshold_pct == null ? [] : [`Alert threshold: ${number(p.threshold_pct)}%`]),
        ...(p.activity ? [`Commercial activity: ${p.activity}`] : []),
        ...(p.start_on ? [`Planned start: ${formatDate(p.start_on)}`] : []),
        ...(p.end_on ? [`Planned end: ${formatDate(p.end_on)}`] : []),
        ...(p.milestones?.length ? ['Milestones:', ...p.milestones.map(m => `- ${m.title}: ${formatDate(m.due_on)}`)] : []),
      ]);
    case 'payment_scheduled':
      link.hash = 'finance-heading';
      return build('Prudent Monitoring payment scheduled', 'Prudent has scheduled a principal payment.', [
        `Scheduled principal: ${money(p.amount_kobo!)}`,
        `Due date: ${formatDate(p.due_on!)}`,
        ...(p.remaining_kobo != null ? [`Remaining on this installment: ${money(p.remaining_kobo)}`] : []),
        ...(p.note ? [`Schedule note: ${p.note}`] : []),
      ]);
    case 'payment_recorded':
      link.hash = 'finance-heading';
      return build('Prudent Monitoring repayment recorded', 'Prudent has recorded a principal repayment on this transaction.', [
        `Principal received: ${money(p.amount_kobo!)}`,
        `Payment date: ${formatDate(p.paid_on!)}`,
        ...(p.reference ? [`Payment reference: ${p.reference}`] : []),
        `Total principal repaid: ${money(p.repaid_kobo!)}`,
        `Outstanding principal: ${money(p.outstanding_kobo!)}`,
      ]);
  }
}
