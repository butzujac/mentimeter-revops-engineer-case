/**
 * Carries out a deal's plan when finance acts, and never twice (R5, D11):
 * - every step is recorded by key once done, and a done step is skipped
 * - before creating anything, the target system is searched for it (Kleer
 *   invoices by foreignId, Stripe subscriptions by opportunity metadata,
 *   the subscription linked on the deal)
 * - every Stripe POST carries an idempotency key per deal and step
 * - one deal runs one execution at a time
 *
 * A failing step stops the run. Approving again resumes after the last done
 * step.
 */
import { now, today } from '@/lib/clock';
import { adminApp, kleer, salesforce, stripe } from '@/lib/connectors';
import { formatMoney } from '@/lib/format';
import type { FieldValue } from '@/lib/systems/types';
import { notFound } from './context';
import type { PlanStep } from './rules';
import { type Notice, notify } from './slack';
import {
  type DealRecord,
  type Decision,
  type Refs,
  readHandoff,
  transition,
  updateHandoff,
} from './store';
import { refreshDeal, type TrackResult } from './track';

const FINANCE_USER = 'Finance';
const PLAN_NAMES: Record<string, string> = { ENT: 'Enterprise', PRO: 'Pro' };
/** Steps that bill the customer. Starting onboarding without a PO skips them. */
const BILLING_STEPS = new Set<PlanStep['type']>([
  'kleer-customer',
  'kleer-invoice',
  'stripe-customer',
  'stripe-subscription',
]);

// ── One execution per deal at a time ─────────────────────────────

const running = new Map<string, Promise<unknown>>();

async function withLock<T>(opportunityId: string, work: () => Promise<T>): Promise<T> {
  const before = running.get(opportunityId) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(work);
  running.set(opportunityId, next);
  try {
    return await next;
  } finally {
    if (running.get(opportunityId) === next) running.delete(opportunityId);
  }
}

// ── Steps ────────────────────────────────────────────────────────

interface StepOutcome {
  result: string;
  refs?: Partial<Refs>;
  attention?: string;
}

const key = (deal: DealRecord, step: PlanStep) => `handoff:${deal.opportunityId}:${step.key}`;

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function runStep(step: PlanStep, deal: DealRecord): Promise<StepOutcome> {
  const opp = deal.opportunityId;
  const accountId = deal.accountId as string;
  const refs = deal.refs;
  switch (step.type) {
    case 'workspace': {
      if (step.action === 'use' && step.workspaceId) {
        return {
          result: `Using workspace ${step.workspaceId}`,
          refs: { workspaceId: step.workspaceId },
        };
      }
      if (step.action === 'link' && step.workspaceId) {
        await adminApp.updateWorkspace(step.workspaceId, { salesforceAccountId: accountId });
        return {
          result: `Linked workspace ${step.workspaceId} to the account`,
          refs: { workspaceId: step.workspaceId },
        };
      }
      const [existing] = await adminApp.listWorkspaces({ salesforceAccountId: accountId });
      if (existing) {
        return { result: `Found workspace ${existing.id}`, refs: { workspaceId: existing.id } };
      }
      const created = await adminApp.createWorkspace({
        name: step.name,
        salesforceAccountId: accountId,
        domain: step.domain,
        region: step.region,
      });
      return { result: `Created workspace ${created.id}`, refs: { workspaceId: created.id } };
    }

    case 'create-subscription': {
      const linked = (await salesforce.getOpportunity(opp)).Subscription_ID__c;
      const existing = linked ? await adminApp.getSubscription(linked).catch(notFound) : null;
      if (existing) {
        return {
          result: `Found ${existing.id}, already linked to the deal`,
          refs: { subscriptionId: existing.id, createdSubscription: true },
        };
      }
      if (!refs.workspaceId) throw new Error('No workspace to put the subscription on');
      const created = await adminApp.createSubscription({
        ...step.input,
        workspaceId: refs.workspaceId,
      });
      // Link it on the deal straight away, so a retry finds it.
      await salesforce.updateOpportunity(opp, { Subscription_ID__c: created.id });
      await adminApp.updateWorkspace(refs.workspaceId, {
        plan: PLAN_NAMES[created.plan] ?? 'Pro',
      });
      return {
        result: `Created ${created.id}: ${created.plan} × ${created.seats}, ${created.startDate} to ${created.endDate} (${created.status})`,
        refs: { subscriptionId: created.id, createdSubscription: true },
      };
    }

    case 'update-subscription': {
      const updated = await adminApp.updateSubscription(step.subscriptionId, { seats: step.seats });
      await salesforce.updateOpportunity(opp, { Subscription_ID__c: updated.id });
      return {
        result: `Updated ${updated.id} to ${updated.seats} seats`,
        refs: { subscriptionId: updated.id, createdSubscription: false },
      };
    }

    case 'end-subscription': {
      const old = await adminApp.getSubscription(step.subscriptionId);
      const start = deal.evaluation?.plan.find((s) => s.type === 'create-subscription');
      const newStart = start?.type === 'create-subscription' ? start.input.startDate : today();
      const endDate = old.endDate >= newStart ? addDays(newStart, -1) : old.endDate;
      await adminApp.updateSubscription(old.id, {
        autoRenew: false,
        endDate,
        ...(endDate < today() ? { status: 'Ended' as const } : {}),
      });
      let card = '';
      if (step.stripeSubscriptionId) {
        await stripe.updateSubscription(
          step.stripeSubscriptionId,
          { cancel_at_period_end: true },
          { idempotencyKey: key(deal, step) },
        );
        card = `; Stripe ${step.stripeSubscriptionId} won't renew`;
      }
      return { result: `Ended ${old.id} on ${endDate}, auto-renew off${card}` };
    }

    case 'kleer-customer': {
      if (step.action === 'use' && step.customerNumber) {
        return {
          result: `Using Kleer customer ${step.customerNumber}`,
          refs: { kleerCustomerNumber: step.customerNumber },
        };
      }
      const input = step.input;
      if (!input) throw new Error('No customer details');
      const found = input.vatNumber
        ? (await kleer.findCustomers({ vatNumber: input.vatNumber }))[0]
        : (await kleer.findCustomers({ email: input.email })).find((c) => c.name === input.name);
      const customer = found ?? (await kleer.createCustomer(input));
      await salesforce.updateAccount(accountId, {
        Kleer_Customer_Number__c: customer.customerNumber,
      });
      return {
        result: `${found ? 'Found' : 'Created'} Kleer customer ${customer.customerNumber}`,
        refs: { kleerCustomerNumber: customer.customerNumber },
      };
    }

    case 'kleer-invoice': {
      if (step.held) throw new Error('The invoice is held until the PO is on the deal');
      if (!refs.kleerCustomerNumber) throw new Error('No Kleer customer');
      // Kleer has no idempotency: look for this deal's invoice before creating one.
      let invoice = (await kleer.findInvoices({ foreignId: opp })).find(
        (i) => i.type === 'invoice' && i.status !== 'credited',
      );
      const found = Boolean(invoice);
      invoice ??= await kleer.createInvoice({
        ...step.input,
        customerNumber: refs.kleerCustomerNumber,
      });
      if (invoice.status === 'draft') invoice = await kleer.sendInvoice(invoice.invoiceNumber);
      if (refs.createdSubscription && refs.subscriptionId) {
        await adminApp.updateSubscription(refs.subscriptionId, {
          billingReference: invoice.invoiceNumber,
        });
      }
      await salesforce.updateOpportunity(opp, { Invoice_Number__c: invoice.invoiceNumber });
      return {
        result: `${found ? 'Found' : 'Created'} and sent invoice ${invoice.invoiceNumber}: ${formatMoney(invoice.totalAmount, invoice.currency)} incl. ${invoice.vatRate}% VAT${invoice.poNumber ? `, PO ${invoice.poNumber}` : ''}`,
        refs: { invoiceNumber: invoice.invoiceNumber },
      };
    }

    case 'stripe-customer': {
      if (step.action === 'use' && step.customerId) {
        return {
          result: `Using Stripe customer ${step.customerId}`,
          refs: { stripeCustomerId: step.customerId },
        };
      }
      if (!step.input) throw new Error('No customer details');
      const metadata = { workspace_id: refs.workspaceId ?? '', salesforce_account_id: accountId };
      const [found] = await stripe.findCustomers({
        metadata: { workspace_id: metadata.workspace_id },
      });
      const customer =
        found ??
        (await stripe.createCustomer(
          { ...step.input, metadata },
          { idempotencyKey: key(deal, step) },
        ));
      return {
        result: `${found ? 'Found' : 'Created'} Stripe customer ${customer.id}`,
        refs: { stripeCustomerId: customer.id },
      };
    }

    case 'stripe-subscription': {
      const customer = refs.stripeCustomerId;
      if (!customer) throw new Error('No Stripe customer');
      let subscription = (await stripe.listSubscriptions({ customer })).find(
        (s) => s.metadata.salesforce_opportunity_id === opp && s.status !== 'canceled',
      );
      const found = Boolean(subscription);
      subscription ??= await stripe.createSubscription(
        {
          ...step.input,
          customer,
          metadata: { salesforce_opportunity_id: opp, workspace_id: refs.workspaceId ?? '' },
        },
        { idempotencyKey: key(deal, step) },
      );
      if (refs.createdSubscription && refs.subscriptionId) {
        await adminApp.updateSubscription(refs.subscriptionId, {
          billingReference: subscription.id,
        });
      }
      const failed = subscription.latest_invoice_status === 'payment_failed';
      return {
        result: `${found ? 'Found' : 'Created'} Stripe subscription ${subscription.id}: ${formatMoney(subscription.amount, subscription.currency)} ${failed ? 'payment FAILED' : 'paid'}`,
        refs: { stripeSubscriptionId: subscription.id },
        attention: failed
          ? `Card payment failed: ${subscription.last_payment_error ?? 'unknown error'}`
          : undefined,
      };
    }

    case 'salesforce-write-back': {
      const fields: Record<string, FieldValue> = {};
      if (refs.subscriptionId) fields.Subscription_ID__c = refs.subscriptionId;
      if (refs.invoiceNumber) fields.Invoice_Number__c = refs.invoiceNumber;
      if (Object.keys(fields).length > 0) await salesforce.updateOpportunity(opp, fields);
      const account = await salesforce.getAccount(accountId);
      const links: Record<string, FieldValue> = {};
      if (refs.workspaceId && account.Workspace_ID__c !== refs.workspaceId) {
        links.Workspace_ID__c = refs.workspaceId;
      }
      if (
        refs.kleerCustomerNumber &&
        account.Kleer_Customer_Number__c !== refs.kleerCustomerNumber
      ) {
        links.Kleer_Customer_Number__c = refs.kleerCustomerNumber;
      }
      if (Object.keys(links).length > 0) await salesforce.updateAccount(accountId, links);
      return {
        result: `Salesforce: ${Object.entries({ ...fields, ...links })
          .map(([k, v]) => `${k} = ${v}`)
          .join(', ')}`,
      };
    }
  }
}

/**
 * Runs the plan's steps that aren't done yet. `onboarding` sets the customer
 * up without billing them (finance started onboarding before the PO).
 */
async function executePlan(
  opportunityId: string,
  mode: 'all' | 'onboarding',
): Promise<{ ok: boolean; error: string | null }> {
  const plan = readHandoff().deals[opportunityId]?.evaluation?.plan ?? [];
  for (const step of plan) {
    const deal = readHandoff().deals[opportunityId];
    if (mode === 'onboarding' && BILLING_STEPS.has(step.type)) continue;
    // The write-back always runs: it only writes links that are missing.
    if (step.type !== 'salesforce-write-back' && deal.steps[step.key]?.status === 'done') continue;
    try {
      const outcome = await runStep(step, deal);
      updateHandoff((handoff) => {
        const record = handoff.deals[opportunityId];
        record.steps[step.key] = {
          key: step.key,
          summary: step.summary,
          status: 'done',
          at: now().toISOString(),
          result: outcome.result,
          error: null,
        };
        Object.assign(record.refs, outcome.refs);
        if (outcome.attention) record.attention = outcome.attention;
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateHandoff((handoff) => {
        const record = handoff.deals[opportunityId];
        const at = now().toISOString();
        record.steps[step.key] = {
          key: step.key,
          summary: step.summary,
          status: 'failed',
          at,
          result: 'Failed',
          error: message,
        };
        transition(record, 'failed', `Step failed: ${step.summary}: ${message}`, at);
      });
      return { ok: false, error: message };
    }
  }
  updateHandoff((handoff) => {
    const record = handoff.deals[opportunityId];
    const at = now().toISOString();
    if (mode === 'all') {
      const what = record.refs.invoiceNumber
        ? `invoice ${record.refs.invoiceNumber} sent`
        : record.refs.stripeSubscriptionId
          ? `card charged (${record.refs.stripeSubscriptionId})`
          : 'set up';
      transition(record, 'done', `Done: ${what}, ${record.refs.subscriptionId ?? ''}`, at);
    } else {
      transition(
        record,
        'approved_waiting_po',
        `Onboarding started: ${record.refs.subscriptionId} set up, invoice waits for the PO`,
        at,
      );
    }
  });
  return { ok: true, error: null };
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Finance approves a deal whose checks all pass: set up and bill it. */
export async function approveDeal(opportunityId: string): Promise<ActionResult> {
  return withLock(opportunityId, async () => {
    // Decide on the data as it is now, not as it was when the page loaded.
    const { deal } = await refreshDeal(opportunityId, 'Approve');
    const retry = deal.state === 'failed' && deal.approval?.decision === 'approve';
    if (deal.state !== 'ready' && !retry) {
      return { ok: false, message: `Not approved: ${deal.evaluation?.headline ?? deal.state}` };
    }
    if (!retry) {
      updateHandoff((handoff) => {
        const record = handoff.deals[opportunityId];
        const at = now().toISOString();
        record.approval = {
          at,
          by: FINANCE_USER,
          decision: 'approve',
          reason: null,
          fingerprint: record.evaluation?.fingerprint ?? '',
        };
        transition(record, 'ready', `Approved by ${FINANCE_USER}`, at);
      });
    }
    const run = await executePlan(opportunityId, 'all');
    await notifyAfterRun(opportunityId, run, { kind: 'approved' });
    return run.ok
      ? { ok: true, message: 'Approved and billed' }
      : { ok: false, message: `A step failed: ${run.error}` };
  });
}

/** Finance decides on a deal missing its PO: stall onboarding, or start it anyway. */
export async function decideOnPo(
  opportunityId: string,
  decision: Exclude<Decision, 'approve'>,
  reason: string,
): Promise<ActionResult> {
  if (!reason.trim()) return { ok: false, message: 'Give a reason for the decision' };
  return withLock(opportunityId, async () => {
    const { deal } = await refreshDeal(opportunityId, decision === 'stall' ? 'Stall' : 'Onboard');
    if (deal.state !== 'po_missing') {
      return { ok: false, message: `No PO decision needed: ${deal.evaluation?.headline}` };
    }
    updateHandoff((handoff) => {
      const record = handoff.deals[opportunityId];
      const at = now().toISOString();
      record.approval = {
        at,
        by: FINANCE_USER,
        decision,
        reason: reason.trim(),
        fingerprint: record.evaluation?.fingerprint ?? '',
      };
      transition(
        record,
        'approved_waiting_po',
        `${FINANCE_USER} ${decision === 'stall' ? 'stalled onboarding' : 'started onboarding'} until the PO arrives: ${reason.trim()}. The invoice is approved and goes out when the PO does.`,
        at,
      );
    });
    if (decision === 'stall') {
      await notify(opportunityId, { kind: 'stalled' });
      return { ok: true, message: 'Onboarding stalled until the PO arrives' };
    }
    const run = await executePlan(opportunityId, 'onboarding');
    await notifyAfterRun(opportunityId, run, { kind: 'onboarding' });
    return run.ok
      ? { ok: true, message: 'Onboarding started; the invoice waits for the PO' }
      : { ok: false, message: `A step failed: ${run.error}` };
  });
}

async function notifyAfterRun(
  opportunityId: string,
  run: { ok: boolean; error: string | null },
  success: Notice,
) {
  if (!run.ok) {
    await notify(opportunityId, { kind: 'failed', error: run.error ?? 'unknown error' });
    return;
  }
  await notify(opportunityId, success);
  const attention = readHandoff().deals[opportunityId]?.attention;
  if (attention?.startsWith('Card payment failed')) {
    await notify(opportunityId, { kind: 'payment_failed', error: attention });
  }
}

/**
 * What happens after the app re-reads a deal (event or re-check): tell the
 * owner about a new deal, send the invoice when an awaited PO arrives, and
 * tell finance when a decision no longer holds.
 */
export async function followUp(result: TrackResult): Promise<void> {
  const id = result.deal.opportunityId;
  if (result.completeAfterPo) {
    await withLock(id, async () => {
      // Check again inside the lock: a duplicate event may have got here first.
      const deal = readHandoff().deals[id];
      if (deal?.state !== 'approved_waiting_po') return;
      updateHandoff((handoff) => {
        transition(
          handoff.deals[id],
          'approved_waiting_po',
          'PO arrived: sending the approved invoice',
          now().toISOString(),
        );
      });
      const run = await executePlan(id, 'all');
      await notifyAfterRun(id, run, { kind: 'po_invoiced' });
    });
    return;
  }
  if (result.nowReady) {
    await notify(id, { kind: 'now_ready', fixed: result.nowReady });
    return;
  }
  if (result.droppedApproval) {
    await notify(id, { kind: 'approval_dropped', reason: result.droppedApproval });
    return;
  }
  if (result.isNew) await notify(id, { kind: 'received' });
}
