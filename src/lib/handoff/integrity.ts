/**
 * The duplicate check on the page: asks the systems themselves, not the app's
 * own records, whether any deal was set up or billed twice (R5), and whether
 * any Slack message went out twice.
 */
import { adminApp, kleer, slack, stripe } from '@/lib/connectors';
import type { DealRecord } from './store';

const APP_SLACK_USER = 'U04HANDOFF';

export interface IntegrityReport {
  deals: number;
  invoices: number;
  cardSubscriptions: number;
  subscriptions: number;
  slackMessages: number;
  duplicates: string[];
}

export async function checkIntegrity(deals: DealRecord[]): Promise<IntegrityReport> {
  const [invoices, cardSubs, subscriptions, channels] = await Promise.all([
    kleer.findInvoices(),
    stripe.listSubscriptions(),
    adminApp.listSubscriptions(),
    slack.listChannels(),
  ]);
  const histories = await Promise.all(
    channels
      .filter((c) => c.name === 'closed-won' || c.name === 'finance-billing')
      .map(async (c) => ({ name: c.name, messages: await slack.history(c.id) })),
  );
  const ids = new Set(deals.map((d) => d.opportunityId));
  const accounts = new Set(deals.map((d) => d.accountId));
  const duplicates: string[] = [];
  const nameOf = (id: string) => deals.find((d) => d.opportunityId === id)?.name ?? id;

  const ours = invoices.filter(
    (i) => i.type === 'invoice' && i.foreignId && ids.has(i.foreignId) && i.status !== 'credited',
  );
  const cards = cardSubs.filter(
    (s) => ids.has(s.metadata.salesforce_opportunity_id ?? '') && s.status !== 'canceled',
  );
  for (const id of ids) {
    const n = ours.filter((i) => i.foreignId === id).length;
    if (n > 1) duplicates.push(`${nameOf(id)}: ${n} invoices in Kleer`);
    const c = cards.filter((s) => s.metadata.salesforce_opportunity_id === id).length;
    if (c > 1) duplicates.push(`${nameOf(id)}: ${c} card subscriptions in Stripe`);
  }

  // Two subscriptions on one account for the same plan and start date.
  const created = subscriptions.filter(
    (s) => s.createdBy === 'api' && accounts.has(s.salesforceAccountId) && s.status !== 'Cancelled',
  );
  const seen = new Map<string, string>();
  for (const s of created) {
    const key = `${s.salesforceAccountId}|${s.plan}|${s.startDate}`;
    const first = seen.get(key);
    if (first) duplicates.push(`${s.id} duplicates ${first} (same account, plan and start date)`);
    else seen.set(key, s.id);
  }

  // The same message twice in the same place.
  let slackMessages = 0;
  for (const { name, messages } of histories) {
    const sent = messages.filter((m) => m.user === APP_SLACK_USER);
    slackMessages += sent.length;
    const texts = new Set<string>();
    for (const m of sent) {
      const key = `${m.threadTs ?? ''}|${m.text}`;
      if (texts.has(key))
        duplicates.push(`#${name}: the same message twice: "${m.text.slice(0, 60)}…"`);
      texts.add(key);
    }
  }

  return {
    deals: deals.length,
    invoices: ours.length,
    cardSubscriptions: cards.length,
    subscriptions: created.length,
    slackMessages,
    duplicates,
  };
}
