import { AlertTriangle, CheckCircle2, CircleAlert, XCircle } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Status } from '@/components/data/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import type { ReminderPlan } from '@/lib/handoff/reminders';
import type { Check, Evaluation, PlanStep } from '@/lib/handoff/rules';
import type { DealRecord } from '@/lib/handoff/store';
import { recheck } from './actions';

const show = (value: unknown) => (value === null || value === undefined ? 'empty' : String(value));

function fixer(check: Check, evaluation: Evaluation): string {
  if (check.fixBy === 'deal_desk') return 'Deal Desk (#deal-desk)';
  return `${evaluation.ownerName ?? 'The deal owner'} in Salesforce`;
}

export function CheckRow({ check, evaluation }: { check: Check; evaluation: Evaluation }) {
  const Icon =
    check.status === 'pass' ? CheckCircle2 : check.status === 'warn' ? AlertTriangle : XCircle;
  const tone =
    check.status === 'pass'
      ? 'text-emerald-600'
      : check.status === 'warn'
        ? 'text-amber-600'
        : check.kind === 'po'
          ? 'text-amber-600'
          : 'text-red-600';
  return (
    <li className="flex gap-2 text-sm">
      <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} />
      <div>
        <span className="font-medium">{check.label}</span>{' '}
        <span className="text-muted-foreground text-xs">{check.rule}</span>
        <div className="text-muted-foreground">{check.message}</div>
        {check.status === 'fail' ? (
          <div className="text-xs">
            <span className="font-medium">Fix:</span> {fixer(check, evaluation)}
            {check.where ? (
              <>
                {' '}
                › <span className="font-mono">{check.where}</span>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function InvoicePreview({ step }: { step: Extract<PlanStep, { type: 'kleer-invoice' }> }) {
  const { input } = step;
  return (
    <div className="rounded-md border bg-muted/30 p-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2 pb-2">
        <span className="font-medium">
          Kleer invoice {step.held ? '(held until the PO arrives)' : ''}
        </span>
        <span className="text-muted-foreground text-xs">
          {formatDate(input.servicePeriod?.start)} – {formatDate(input.servicePeriod?.end)} ·{' '}
          {input.paymentTermsDays} days · PO {input.poNumber ?? 'missing'} · Ref{' '}
          {input.yourReference ?? 'none'}
        </span>
      </div>
      <table className="w-full text-xs">
        <tbody>
          {input.lines.map((line) => (
            <tr key={line.description} className="border-t">
              <td className="py-1 pr-2">{line.description}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{line.quantity} ×</td>
              <td className="py-1 pr-2 text-right tabular-nums">
                {formatMoney(line.unitPrice, input.currency)}
              </td>
              <td className="py-1 pr-2 text-right tabular-nums">
                {line.discountPercent ? `−${line.discountPercent}%` : ''}
              </td>
              <td className="py-1 text-right tabular-nums">
                {formatMoney(
                  Math.round(
                    line.quantity * line.unitPrice * (1 - (line.discountPercent ?? 0) / 100) * 100,
                  ) / 100,
                  input.currency,
                )}
              </td>
            </tr>
          ))}
          <tr className="border-t font-medium">
            <td className="py-1" colSpan={4}>
              Net (Kleer adds VAT)
            </td>
            <td className="py-1 text-right tabular-nums">
              {formatMoney(step.netAmount, input.currency)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function History({ deal }: { deal: DealRecord }) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">
        History: events {deal.events.map((e) => `#${e.replayId}`).join(', ') || 'none'}
        {deal.duplicateDeliveries > 0
          ? ` · ${deal.duplicateDeliveries} duplicate${deal.duplicateDeliveries === 1 ? '' : 's'} ignored`
          : ''}
      </summary>
      <div className="grid gap-3 pt-2 md:grid-cols-2">
        <ul className="flex flex-col gap-1.5">
          {deal.events.map((e) => (
            <li key={e.replayId}>
              <span className="font-mono">
                #{e.replayId} {e.type.replace('opportunity.', '')}
              </span>{' '}
              <span className="text-muted-foreground">{e.changedFields.join(', ')}</span>
              {e.outcome === 'ignored_write_back' ? (
                <div className="text-muted-foreground">
                  Ignored: only the app's own write-back changed
                </div>
              ) : null}
              {e.stale.map((s) => (
                <div key={s.field} className="text-amber-700 dark:text-amber-400">
                  Snapshot said {s.field} = {show(s.snapshot)}, Salesforce now says{' '}
                  {show(s.current)}. Used the current value.
                </div>
              ))}
            </li>
          ))}
        </ul>
        <ul className="flex flex-col gap-1.5">
          {deal.transitions.map((t) => (
            <li key={`${t.at}-${t.reason}`}>
              <span className="text-muted-foreground">{formatDateTime(t.at)}</span>{' '}
              <span className="font-medium">{t.to.replace('_', ' ')}</span>
              <div className="text-muted-foreground">{t.reason}</div>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

const DECISION_TEXT = {
  approve: 'Approved',
  stall: 'Onboarding stalled until the PO arrives',
  onboard: 'Onboarding started before the PO',
} as const;

function ApprovalBlock({ deal }: { deal: DealRecord }) {
  const a = deal.approval;
  if (!a) return null;
  return (
    <div className="rounded-md border bg-muted/30 p-2 text-sm">
      <span className="font-medium">{DECISION_TEXT[a.decision]}</span> by {a.by},{' '}
      {formatDateTime(a.at)}
      {a.reason ? <div className="text-muted-foreground">Reason: {a.reason}</div> : null}
      {deal.state === 'approved_waiting_po' ? (
        <div className="text-muted-foreground">
          The invoice is approved. It is created and sent once, automatically, when the PO is on the
          deal.
        </div>
      ) : null}
    </div>
  );
}

function StepsBlock({ deal }: { deal: DealRecord }) {
  const steps = Object.values(deal.steps);
  if (steps.length === 0) return null;
  return (
    <div className="text-sm">
      <div className="pb-1 font-medium text-xs">Carried out</div>
      <ul className="flex flex-col gap-1">
        {steps.map((s) => (
          <li key={s.key} className="flex gap-2">
            {s.status === 'done' ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            ) : (
              <XCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
            )}
            <span>
              {s.result}
              {s.error ? <span className="text-red-600"> {s.error}</span> : null}
              <span className="text-muted-foreground text-xs"> · {formatDateTime(s.at)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SlackBlock({ deal }: { deal: DealRecord }) {
  if (deal.slack.log.length === 0) return null;
  const failed = deal.slack.log.filter((m) => !m.ok).length;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">
        Slack: {deal.slack.log.length} message{deal.slack.log.length === 1 ? '' : 's'}
        {failed > 0 ? <span className="text-red-600"> · {failed} failed to send</span> : null}
      </summary>
      <ul className="flex flex-col gap-1.5 pt-2">
        {deal.slack.log.map((m) => (
          <li key={`${m.at}-${m.channel}-${m.text.slice(0, 20)}`}>
            <span className="font-medium">{m.channel}</span>{' '}
            <span className="text-muted-foreground">{formatDateTime(m.at)}</span>
            {m.ok ? null : <span className="text-red-600"> not sent: {m.error}</span>}
            <div className="whitespace-pre-wrap text-muted-foreground">{m.text}</div>
          </li>
        ))}
      </ul>
    </details>
  );
}

function refsLine(deal: DealRecord): string | null {
  const r = deal.refs;
  const parts = [
    r.workspaceId && `Workspace ${r.workspaceId}`,
    r.subscriptionId && `Subscription ${r.subscriptionId}`,
    r.kleerCustomerNumber && `Kleer customer ${r.kleerCustomerNumber}`,
    r.invoiceNumber && `Invoice ${r.invoiceNumber}`,
    r.stripeSubscriptionId && `Stripe ${r.stripeSubscriptionId}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function DealCard({
  deal,
  actions,
  reminder,
  onboardingReminder,
}: {
  deal: DealRecord;
  actions?: ReactNode;
  reminder?: ReminderPlan | null;
  onboardingReminder?: ReminderPlan | null;
}) {
  const e = deal.evaluation;
  const invoice = e?.plan.find(
    (s): s is Extract<PlanStep, { type: 'kleer-invoice' }> => s.type === 'kleer-invoice',
  );
  const failing = e?.checks.filter((c) => c.status === 'fail') ?? [];
  const passing = e?.checks.filter((c) => c.status !== 'fail') ?? [];
  const showPlan =
    e && (e.verdict === 'ready' || e.verdict === 'po_missing') && deal.state !== 'done';
  const links = refsLine(deal);
  const slackFailed = deal.slack.log.filter((m) => !m.ok).length;
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Link href={`/deals/${deal.opportunityId}`} className="font-medium hover:underline">
              {deal.name}
            </Link>
            <div className="text-muted-foreground text-xs">
              {e?.ownerName ?? 'Unknown owner'}
              {e?.billingSystem ? ` · ${e.billingSystem}` : ''}
              {e?.firstPayment
                ? ` · ${e.billingSystem === 'Stripe' ? 'charge' : 'invoice'} ${formatMoney(e.firstPayment.amount, e.firstPayment.currency)}`
                : ''}
              {e?.arr ? ` · ARR ${formatMoney(e.arr.amount, e.arr.currency)}` : ''}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            <form action={recheck}>
              <input type="hidden" name="opportunityId" value={deal.opportunityId} />
              <Button variant="ghost" size="sm" type="submit">
                Re-check
              </Button>
            </form>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {deal.attention ? (
          <div className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            {deal.attention}
          </div>
        ) : null}
        <ApprovalBlock deal={deal} />
        {e && !deal.approval ? <p className="text-sm">{e.headline}</p> : null}
        {e && failing.length > 0 && deal.state === 'blocked' ? (
          <ul className="flex flex-col gap-2">
            {failing.map((c) => (
              <CheckRow key={c.id} check={c} evaluation={e} />
            ))}
          </ul>
        ) : null}
        {links ? <p className="text-muted-foreground text-xs">{links}</p> : null}
        {reminder ? (
          <p className="text-xs">
            <span className="font-medium">
              {reminder.kind === 'blocked' ? 'Fix reminders' : 'PO reminders'}:
            </span>{' '}
            {(reminder.kind === 'blocked' ? deal.blockedReminders : deal.reminders).count} sent
            {(reminder.kind === 'blocked' ? deal.blockedReminders : deal.reminders).lastDate
              ? `, last ${formatDate((reminder.kind === 'blocked' ? deal.blockedReminders : deal.reminders).lastDate)}`
              : ''}{' '}
            · next {reminder.due ? 'due now' : formatDate(reminder.nextDate)} · contract starts{' '}
            {formatDate(reminder.deadline)}
            {reminder.daysLeft < 0 ? (
              <span className="text-red-600"> ({-reminder.daysLeft} days ago, escalated)</span>
            ) : null}
          </p>
        ) : null}
        {e?.dealType === 'New' && deal.refs.subscriptionId ? (
          <p className="text-xs">
            <span className="font-medium">Onboarding:</span>{' '}
            {deal.onboarding.status === 'started'
              ? `started ${formatDateTime(deal.onboarding.at)}`
              : deal.onboarding.status === 'delayed'
                ? `delayed to ${formatDate(deal.onboarding.until)} (${deal.onboarding.reason})`
                : 'not started'}
            {deal.onboarding.status !== 'started'
              ? ` · ${deal.onboarding.reminders.count} reminder${deal.onboarding.reminders.count === 1 ? '' : 's'} sent`
              : ''}
            {onboardingReminder
              ? ` · next ${onboardingReminder.due ? 'due now' : formatDate(onboardingReminder.nextDate)}`
              : ''}
            {onboardingReminder && onboardingReminder.daysLeft < 0 ? (
              <span className="text-red-600">
                {' '}
                (contract started {-onboardingReminder.daysLeft} days ago)
              </span>
            ) : null}
          </p>
        ) : null}
        <details className="group">
          <summary className="cursor-pointer text-muted-foreground text-xs">
            Details: {invoice && showPlan && !deal.refs.invoiceNumber ? 'invoice preview, ' : ''}
            {showPlan ? 'plan, ' : ''}
            {e ? `${e.checks.length} checks, ` : ''}
            {deal.slack.log.length} Slack message{deal.slack.log.length === 1 ? '' : 's'}
            {slackFailed > 0 ? <span className="text-red-600"> ({slackFailed} failed)</span> : null}
            , history
          </summary>
          <div className="flex flex-col gap-3 pt-3">
            {e && failing.length > 0 && deal.state !== 'blocked' ? (
              <ul className="flex flex-col gap-2">
                {failing.map((c) => (
                  <CheckRow key={c.id} check={c} evaluation={e} />
                ))}
              </ul>
            ) : null}
            <StepsBlock deal={deal} />
            {showPlan && invoice && !deal.refs.invoiceNumber ? (
              <InvoicePreview step={invoice} />
            ) : null}
            {showPlan ? (
              <div className="text-sm">
                <div className="pb-1 font-medium text-xs">What approving does</div>
                <ol className="list-decimal pl-5">
                  {e.plan.map((s) => (
                    <li key={s.key}>{s.summary}</li>
                  ))}
                </ol>
              </div>
            ) : null}
            {e && passing.length > 0 ? (
              <div>
                <div className="flex items-center gap-1 pb-1 font-medium text-xs">
                  <CircleAlert className="size-3" />
                  {passing.length} checks passed
                  {passing.some((c) => c.status === 'warn') ? ', with warnings' : ''}
                </div>
                <ul className="flex flex-col gap-2">
                  {passing.map((c) => (
                    <CheckRow key={c.id} check={c} evaluation={e} />
                  ))}
                </ul>
              </div>
            ) : null}
            <SlackBlock deal={deal} />
            <History deal={deal} />
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

export function StateBadge({ state }: { state: DealRecord['state'] }) {
  const tone = {
    ready: 'good',
    po_missing: 'warn',
    blocked: 'bad',
    withdrawn: 'muted',
    done: 'good',
    unknown: 'bad',
    approved_waiting_po: 'warn',
    failed: 'bad',
  } as const;
  return <Status value={state.replace('_', ' ')} tone={tone[state]} />;
}
