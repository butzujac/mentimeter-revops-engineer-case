/**
 * PO reminders (decisions D15, D20). A deal waiting for its PO gets a
 * reminder in #finance-billing, mentioning the deal owner:
 * - every other day while the contract starts more than 7 days out
 * - daily in the last 7 days
 * - daily after the start date, escalated to billing: the customer may be
 *   using the product unbilled, or waiting for onboarding
 *
 * Nothing runs in the background: finance presses "Run PO reminders", and
 * the throttle stops repeats. Pressing it twice in a day sends nothing new.
 */
import { today } from '@/lib/clock';
import type { PlanStep } from './rules';
import { notify } from './slack';
import { type DealRecord, readHandoff, updateHandoff } from './store';

export interface ReminderPlan {
  opportunityId: string;
  name: string;
  /** Contract start, the invoice deadline (D20) */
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

function deadlineOf(deal: DealRecord): string | null {
  const invoice = deal.evaluation?.plan.find(
    (s): s is Extract<PlanStep, { type: 'kleer-invoice' }> => s.type === 'kleer-invoice',
  );
  return invoice?.input.servicePeriod?.start ?? null;
}

export function reminderPlan(deal: DealRecord, day = today()): ReminderPlan | null {
  if (!awaitsPo(deal)) return null;
  const deadline = deadlineOf(deal);
  if (!deadline) return null;
  const daysLeft = days(day, deadline);
  const interval = daysLeft > 7 ? 2 : 1;
  const nextDate = deal.reminders.lastDate ? addDays(deal.reminders.lastDate, interval) : day;
  return {
    opportunityId: deal.opportunityId,
    name: deal.name,
    deadline,
    daysLeft,
    due: nextDate <= day,
    nextDate,
  };
}

export async function runReminders(day = today()) {
  const plans = Object.values(readHandoff().deals)
    .map((d) => reminderPlan(d, day))
    .filter((p): p is ReminderPlan => p !== null);
  const due = plans.filter((p) => p.due);
  for (const plan of due) {
    // Record first, so a second press while Slack answers can't send it twice.
    const count = updateHandoff((handoff) => {
      const deal = handoff.deals[plan.opportunityId];
      deal.reminders = { count: deal.reminders.count + 1, lastDate: day };
      return deal.reminders.count;
    });
    await notify(plan.opportunityId, {
      kind: 'po_reminder',
      count,
      deadline: plan.deadline,
      daysLeft: plan.daysLeft,
    });
  }
  return { sent: due.length, notDue: plans.length - due.length, plans };
}
