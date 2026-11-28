/**
 * Slack for the hand-off (decisions D6, D14):
 * - #closed-won: a reply in the thread of Salesforce's "closed" post (a new
 *   post when there is none) with what the deal needs and who acts, mentioning
 *   the deal owner and the account's CSM.
 * - #finance-billing: finance decisions, invoices sent, payment problems.
 *
 * Slack answers HTTP 200 with `ok: false` when it fails. A failure never
 * stops the hand-off: it is recorded on the deal and shown in the app.
 */
import { now } from '@/lib/clock';
import { ConnectorError, slack } from '@/lib/connectors';
import { formatDate, formatMoney } from '@/lib/format';
import type { Check } from './rules';
import { type DealRecord, readHandoff, type SlackLogEntry, updateHandoff } from './store';

export const CLOSED_WON = '#closed-won';
export const FINANCE = '#finance-billing';
const SALESFORCE_BOT = 'U04SFBOT00';
const APP_URL = process.env.APP_URL ?? 'http://localhost:3000';
/** Credit control: told when a card payment fails (Tom, voices.md). */
const CREDIT_CONTROL_EMAIL = 'tom.becker@mentimeter.example';
/** Billing: escalated to when a PO is still missing after the start date. */
const BILLING_EMAIL = 'maja.ek@mentimeter.example';

export type Notice =
  | { kind: 'received' }
  | { kind: 'approved' }
  | { kind: 'stalled' }
  | { kind: 'onboarding' }
  | { kind: 'po_invoiced' }
  | { kind: 'approval_dropped'; reason: string }
  | { kind: 'failed'; error: string }
  | { kind: 'payment_failed'; error: string }
  | { kind: 'po_reminder'; count: number; deadline: string; daysLeft: number }
  | { kind: 'now_ready'; fixed: string[] }
  | { kind: 'blocked_reminder'; count: number; deadline: string; daysLeft: number }
  | { kind: 'onboarding_reminder'; count: number; deadline: string; daysLeft: number }
  | { kind: 'onboarding_started' }
  | { kind: 'onboarding_delayed'; until: string; reason: string };

/** Posts one message. Returns the outcome instead of throwing. */
export async function postSafely(
  channel: string,
  text: string,
  threadTs?: string | null,
): Promise<SlackLogEntry & { ts: string | null }> {
  const at = now().toISOString();
  try {
    const message = await slack.postMessage({
      channel,
      text,
      ...(threadTs ? { thread_ts: threadTs } : {}),
    });
    return { at, channel, text, ok: true, error: null, ts: message.ts };
  } catch (error) {
    const code = error instanceof ConnectorError ? error.code : String(error);
    return { at, channel, text, ok: false, error: code, ts: null };
  }
}

async function mention(email: string | null): Promise<string | null> {
  if (!email) return null;
  try {
    return `<@${(await slack.lookupUserByEmail(email)).id}>`;
  } catch {
    return null;
  }
}

/** Salesforce's own "closed" post for the deal in #closed-won, if there is one. */
async function findThread(deal: DealRecord): Promise<string | null> {
  if (deal.slack.threadTs) return deal.slack.threadTs;
  try {
    const channel = (await slack.listChannels()).find((c) => c.name === 'closed-won');
    if (!channel || !deal.accountName) return null;
    const post = (await slack.history(channel.id)).find(
      (m) => m.user === SALESFORCE_BOT && m.text.includes(`closed ${deal.accountName}:`),
    );
    return post?.ts ?? null;
  } catch {
    return null;
  }
}

const link = (deal: DealRecord) => `<${APP_URL}/deals/${deal.opportunityId}|${deal.name}>`;

function failingText(checks: Check[]): string {
  return checks
    .filter((c) => c.status === 'fail')
    .map((c) => `• ${c.label}: ${c.message}${c.where ? `\n   → fix in ${c.where}` : ''}`)
    .join('\n');
}

const SOURCE_OF_TRUTH =
  'Salesforce is the source of truth: once it is right there, the hand-off picks it up by itself and finance is told it can approve.';

function invoiceText(deal: DealRecord): string {
  const e = deal.evaluation;
  const amount = e?.firstPayment ? formatMoney(e.firstPayment.amount, e.firstPayment.currency) : '';
  if (deal.refs.invoiceNumber) return `invoice ${deal.refs.invoiceNumber} (${amount} net)`;
  if (deal.refs.stripeSubscriptionId)
    return `card charge ${amount} (${deal.refs.stripeSubscriptionId})`;
  return amount;
}

/** The messages for a notice: [channel, text, in the #closed-won thread?]. */
function compose(
  deal: DealRecord,
  notice: Notice,
  owner: string,
  csm: string | null,
  creditControl: string,
  billing: string,
): [string, string, boolean][] {
  const e = deal.evaluation;
  const start = e?.plan.find((s) => s.type === 'create-subscription');
  const startDate =
    start?.type === 'create-subscription' ? formatDate(start.input.startDate) : 'the start date';
  const sub = deal.refs.subscriptionId ?? 'the subscription';
  const cs = csm ? `${csm} ` : '';
  const reason = deal.approval?.reason ? ` Reason: ${deal.approval.reason}` : '';
  const contact = e?.billingContactName ? ` from ${e.billingContactName}` : '';
  switch (notice.kind) {
    case 'received':
      if (deal.state === 'ready') {
        return [
          [
            CLOSED_WON,
            `📋 Hand-off: all billing checks pass. Waiting for finance to approve. ${link(deal)}`,
            true,
          ],
        ];
      }
      if (deal.state === 'po_missing') {
        return [
          [
            CLOSED_WON,
            `📋 Hand-off: the customer requires a PO and the deal has none. ${owner} please get the PO${contact} and add it in Salesforce. Finance decides whether onboarding starts meanwhile. ${link(deal)}`,
            true,
          ],
        ];
      }
      if (deal.state === 'blocked' && e) {
        const deskOnly = e.checks.every((c) => c.status !== 'fail' || c.fixBy === 'deal_desk');
        const who = deskOnly ? '#deal-desk' : owner;
        return [
          [
            CLOSED_WON,
            `⛔ Hand-off blocked, nothing is set up or billed yet. ${who} please fix in Salesforce:\n${failingText(e.checks)}\n${SOURCE_OF_TRUTH} ${link(deal)}`,
            true,
          ],
        ];
      }
      return [];
    case 'approved':
      return [
        [
          CLOSED_WON,
          `✅ Approved by finance: ${invoiceText(deal)} sent, ${sub} from ${startDate}. ${cs}the customer is ready for onboarding. ${owner} ${link(deal)}`,
          true,
        ],
        [FINANCE, `✅ ${link(deal)}: ${invoiceText(deal)} sent, ${sub} set up.`, false],
      ];
    case 'stalled':
      return [
        [
          FINANCE,
          `⏸ ${link(deal)}: onboarding on hold until the PO arrives. The invoice is approved and goes out by itself when it does.${reason} ${owner} please get the PO${contact}.`,
          false,
        ],
        [
          CLOSED_WON,
          `⏸ Finance has put onboarding on hold until the PO is on the deal. ${owner} ${cs}`,
          true,
        ],
      ];
    case 'onboarding':
      return [
        [
          FINANCE,
          `▶️ ${link(deal)}: onboarding starts without the PO (${sub} is set up). The invoice is approved and goes out by itself when the PO arrives.${reason} ${owner} please get the PO${contact}.`,
          false,
        ],
        [
          CLOSED_WON,
          `▶️ ${cs}you can start onboarding: ${sub} is live from ${startDate}. The invoice waits for the PO. ${owner}`,
          true,
        ],
      ];
    case 'po_invoiced': {
      const before =
        deal.approval?.decision === 'onboard'
          ? 'onboarding can continue'
          : 'onboarding can start now';
      const step = e?.plan.find((s) => s.type === 'kleer-invoice');
      const po = step?.type === 'kleer-invoice' ? step.input.poNumber : null;
      return [
        [
          FINANCE,
          `📨 ${link(deal)}: PO ${po ?? ''} arrived, ${invoiceText(deal)} sent automatically (approved ${formatDate(deal.approval?.at)}).`,
          false,
        ],
        [
          CLOSED_WON,
          `📨 PO received and ${invoiceText(deal)} sent. ${cs}${before}. ${owner}`,
          true,
        ],
      ];
    }
    case 'approval_dropped':
      return [
        [
          FINANCE,
          `↩️ ${link(deal)} changed in Salesforce after finance decided, so it's back in the queue: ${notice.reason}`,
          false,
        ],
      ];
    case 'now_ready':
      return [
        [
          FINANCE,
          `🟢 ${link(deal)} is ready to approve${e?.firstPayment ? ` (${e.billingSystem === 'Stripe' ? 'card charge' : 'invoice'} ${formatMoney(e.firstPayment.amount, e.firstPayment.currency)})` : ''}. Fixed in Salesforce:\n${notice.fixed.map((f) => `• ${f}`).join('\n')}`,
          false,
        ],
        [CLOSED_WON, `🟢 Fixed in Salesforce, thanks ${owner}. Now with finance to approve.`, true],
      ];
    case 'blocked_reminder': {
      if (!e) return [];
      const deskOnly = e.checks.every((c) => c.status !== 'fail' || c.fixBy === 'deal_desk');
      const who = deskOnly ? '#deal-desk' : owner;
      const late = notice.daysLeft < 0;
      const when = late
        ? `started ${formatDate(notice.deadline)} (${-notice.daysLeft} days ago)`
        : notice.daysLeft === 0
          ? 'starts today'
          : `starts ${formatDate(notice.deadline)} (in ${notice.daysLeft} day${notice.daysLeft === 1 ? '' : 's'})`;
      const messages: [string, string, boolean][] = [
        [
          CLOSED_WON,
          `🔁 Reminder #${notice.count}: the contract ${when} and the hand-off is still blocked, so nothing is set up or billed. ${who} please fix in Salesforce:\n${failingText(e.checks)}`,
          true,
        ],
      ];
      if (late) {
        messages.push([
          FINANCE,
          `🚨 ${link(deal)} ${when} and is still blocked in Salesforce: not set up, not billed. ${who} has been reminded ${notice.count} time${notice.count === 1 ? '' : 's'}.`,
          false,
        ]);
      }
      return messages;
    }
    case 'onboarding_reminder': {
      const who = csm ?? 'No CSM is named on the account, so finance decides who runs it.';
      if (notice.daysLeft < 0) {
        return [
          [
            CLOSED_WON,
            `🧭 Onboarding reminder #${notice.count}: the contract started ${formatDate(notice.deadline)} (${-notice.daysLeft} days ago) and onboarding isn't marked started. ${who} kick it off, or delay it with a date in the hand-off app. ${link(deal)}`,
            true,
          ],
        ];
      }
      const when =
        notice.daysLeft === 0
          ? 'today'
          : `in ${notice.daysLeft} day${notice.daysLeft === 1 ? '' : 's'}`;
      return [
        [
          CLOSED_WON,
          `🧭 Onboarding reminder #${notice.count}: the contract starts ${formatDate(notice.deadline)} (${when}) and ${sub} is set up. ${who} book the kickoff, or delay it with a date in the hand-off app. ${link(deal)}`,
          true,
        ],
      ];
    }
    case 'onboarding_started':
      return [
        [
          CLOSED_WON,
          `🚀 Onboarding started${deal.onboarding.reason ? `: ${deal.onboarding.reason}` : '.'} ${owner}`,
          true,
        ],
      ];
    case 'onboarding_delayed':
      return [
        [
          CLOSED_WON,
          `⏳ Onboarding delayed to ${formatDate(notice.until)}: ${notice.reason}. Reminders pause until then. ${owner} ${cs}`,
          true,
        ],
      ];
    case 'po_reminder': {
      const status =
        deal.approval?.decision === 'onboard'
          ? 'The customer is onboarding but not billed.'
          : deal.approval?.decision === 'stall'
            ? 'Onboarding is on hold.'
            : 'Finance has not decided on onboarding yet.';
      if (notice.daysLeft < 0) {
        return [
          [
            FINANCE,
            `🚨 PO reminder #${notice.count}: ${link(deal)} started ${formatDate(notice.deadline)} (${-notice.daysLeft} days ago) and still has no PO, so it isn't invoiced. ${status} ${owner} please get the PO${contact} today. ${billing} escalated to you.`,
            false,
          ],
        ];
      }
      const when =
        notice.daysLeft === 0
          ? 'today'
          : `in ${notice.daysLeft} day${notice.daysLeft === 1 ? '' : 's'}`;
      return [
        [
          FINANCE,
          `⏰ PO reminder #${notice.count}: ${link(deal)} starts ${formatDate(notice.deadline)} (${when}) and has no PO, so the invoice can't go out. ${status} ${owner} please get the PO${contact} and add it in Salesforce.`,
          false,
        ],
      ];
    }
    case 'payment_failed':
      return [
        [
          FINANCE,
          `💳 ${link(deal)}: ${notice.error}. ${creditControl} the subscription is set up but unpaid. ${owner}`,
          false,
        ],
      ];
    case 'failed':
      return [
        [
          FINANCE,
          `⚠️ ${link(deal)}: a hand-off step failed: ${notice.error}. Nothing after it ran; approving again retries.`,
          false,
        ],
      ];
  }
}

/** Sends the messages for a notice and records each outcome on the deal. */
export async function notify(opportunityId: string, notice: Notice): Promise<SlackLogEntry[]> {
  const deal = readHandoff().deals[opportunityId];
  if (!deal) return [];
  const e = deal.evaluation;
  const owner = (await mention(e?.ownerEmail ?? null)) ?? e?.ownerName ?? 'Deal owner';
  // No named CSM: no mention, finance decides (D14).
  const csm = await mention(e?.csmEmail ?? null);
  const creditControl = (await mention(CREDIT_CONTROL_EMAIL)) ?? 'Credit control:';
  const billing = (await mention(BILLING_EMAIL)) ?? 'Billing:';
  const messages = compose(deal, notice, owner, csm, creditControl, billing);
  let threadTs = messages.some(([, , inThread]) => inThread) ? await findThread(deal) : null;
  const log: SlackLogEntry[] = [];
  for (const [channel, text, inThread] of messages) {
    const result = await postSafely(channel, text, inThread ? threadTs : null);
    // No Salesforce post to reply to: the first message starts the thread.
    if (inThread && !threadTs && result.ts) threadTs = result.ts;
    const { ts: _ts, ...entry } = result;
    log.push(entry);
  }
  updateHandoff((handoff) => {
    const record = handoff.deals[opportunityId];
    if (!record) return;
    record.slack.threadTs = threadTs ?? record.slack.threadTs;
    record.slack.log.push(...log);
  });
  return log;
}
