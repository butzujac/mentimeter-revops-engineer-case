/**
 * Reminders, sent when finance presses "Run reminders". Nothing runs in the
 * background, and a per-deal throttle means pressing it twice in a day sends
 * nothing new. Both kinds count down to the contract start date (D20):
 * every other day while it is more than 7 days out, then daily.
 *
 * - PO reminders (D15, D38): #finance-billing, mentioning the deal owner, for
 *   deals waiting on their PO. Escalated to billing after the start date.
 * - Blocked reminders (D44): the deal's #closed-won thread, mentioning the
 *   rep (or #deal-desk), listing what to fix in Salesforce. After the start
 *   date, #finance-billing hears too.
 * - Onboarding reminders (D43): the deal's #closed-won thread, mentioning the
 *   CSM, for new customers whose subscription is set up. Onboarding is ours
 *   to do, so nobody chases the customer; the CSM marks it started, or delays
 *   it to a date, which pauses the reminders until then.
 */
import { today } from '@/lib/clock';
import type { PlanStep } from './rules';
import { notify } from './slack';
import { type DealRecord, readHandoff, updateHandoff } from './store';

export type ReminderKind = 'po' | 'blocked' | 'onboarding';

export interface ReminderPlan {
  kind: ReminderKind;
  opportunityId: string;
  name: string;
  /** Contract start: the invoice deadline and the onboarding date */
  deadline: string;
  daysLeft: number;
  due: boolean;
  /** The first day the next reminder may go out */
  nextDate: string;
}

const days = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Waiting for a PO: undecided, or decided and the PO is still missing. */
export function awaitsPo(deal: DealRecord): boolean {
  const poMissing = deal.evaluation?.checks.some((c) => c.id === 'R3' && c.status === 'fail');
  return (
    Boolean(poMissing) && (deal.state === 'po_missing' || deal.state === 'approved_waiting_po')
  );
}

/** A new customer whose subscription exists and whose onboarding hasn't started. */
export function awaitsOnboarding(deal: DealRecord, day = today()): boolean {
  if (deal.evaluation?.dealType !== 'New' || !deal.refs.subscriptionId) return false;
  const live =
    deal.state === 'done' ||
    (deal.state === 'approved_waiting_po' && deal.approval?.decision === 'onboard');
  if (!live || deal.onboarding.status === 'started') return false;
  return deal.onboarding.status !== 'delayed' || (deal.onboarding.until ?? '') <= day;
}

function startDateOf(deal: DealRecord): string | null {
  const plan = deal.evaluation?.plan ?? [];
  const subscription = plan.find(
    (s): s is Extract<PlanStep, { type: 'create-subscription' }> =>
      s.type === 'create-subscription',
  );
  if (subscription) return subscription.input.startDate;
  const invoice = plan.find(
    (s): s is Extract<PlanStep, { type: 'kleer-invoice' }> => s.type === 'kleer-invoice',
  );
  return invoice?.input.servicePeriod?.start ?? deal.evaluation?.startDate ?? null;
}

function plan(
  kind: ReminderKind,
  deal: DealRecord,
  lastDate: string | null,
  day: string,
): ReminderPlan | null {
  const deadline = startDateOf(deal);
  if (!deadline) return null;
  const daysLeft = days(day, deadline);
  const interval = daysLeft > 7 ? 2 : 1;
  const nextDate = lastDate ? addDays(lastDate, interval) : day;
  return {
    kind,
    opportunityId: deal.opportunityId,
    name: deal.name,
    deadline,
    daysLeft,
    due: nextDate <= day,
    nextDate,
  };
}

/** The reminder a deal waits on: its PO, or a fix in Salesforce. */
export function reminderPlan(deal: DealRecord, day = today()): ReminderPlan | null {
  if (awaitsPo(deal)) return plan('po', deal, deal.reminders.lastDate, day);
  if (deal.state === 'blocked') return plan('blocked', deal, deal.blockedReminders.lastDate, day);
  return null;
}

export function onboardingPlan(deal: DealRecord, day = today()): ReminderPlan | null {
  if (!awaitsOnboarding(deal, day)) return null;
  // After a delay, reminders start again on the new date.
  const delayedUntil = deal.onboarding.status === 'delayed' ? deal.onboarding.until : null;
  const last = deal.onboarding.reminders.lastDate;
  const lastDate = delayedUntil && (!last || last < delayedUntil) ? null : last;
  return plan('onboarding', deal, lastDate, day);
}

export async function runReminders(day = today()) {
  const deals = Object.values(readHandoff().deals);
  const plans = [
    ...deals.map((d) => reminderPlan(d, day)),
    ...deals.map((d) => onboardingPlan(d, day)),
  ].filter((p): p is ReminderPlan => p !== null);
  const due = plans.filter((p) => p.due);
  for (const p of due) {
    // Record first, so a second press while Slack answers can't send it twice.
    const count = updateHandoff((handoff) => {
      const deal = handoff.deals[p.opportunityId];
      const counter =
        p.kind === 'po'
          ? deal.reminders
          : p.kind === 'blocked'
            ? deal.blockedReminders
            : deal.onboarding.reminders;
      counter.count += 1;
      counter.lastDate = day;
      return counter.count;
    });
    await notify(p.opportunityId, {
      kind: `${p.kind}_reminder` as const,
      count,
      deadline: p.deadline,
      daysLeft: p.daysLeft,
    });
  }
  return {
    sent: due.length,
    po: due.filter((p) => p.kind === 'po').length,
    blocked: due.filter((p) => p.kind === 'blocked').length,
    onboarding: due.filter((p) => p.kind === 'onboarding').length,
    notDue: plans.length - due.length,
    plans,
  };
}

/** The CSM marks onboarding started, or delays it to a date. */
export async function setOnboarding(
  opportunityId: string,
  action: 'start' | 'delay',
  until: string | null,
  reason: string,
): Promise<{ ok: boolean; message: string }> {
  const deal = readHandoff().deals[opportunityId];
  if (!deal?.refs.subscriptionId) return { ok: false, message: 'Not set up yet' };
  if (action === 'delay') {
    if (!until || until < today()) return { ok: false, message: 'Pick a date from today on' };
    if (!reason.trim()) return { ok: false, message: 'Give a reason for the delay' };
  }
  const at = new Date().toISOString();
  updateHandoff((handoff) => {
    const record = handoff.deals[opportunityId];
    record.onboarding.status = action === 'start' ? 'started' : 'delayed';
    record.onboarding.until = action === 'delay' ? until : null;
    record.onboarding.reason = reason.trim() || null;
    record.onboarding.at = at;
  });
  await notify(
    opportunityId,
    action === 'start'
      ? { kind: 'onboarding_started' }
      : { kind: 'onboarding_delayed', until: until as string, reason: reason.trim() },
  );
  return {
    ok: true,
    message: action === 'start' ? 'Onboarding marked started' : `Onboarding delayed to ${until}`,
  };
}
