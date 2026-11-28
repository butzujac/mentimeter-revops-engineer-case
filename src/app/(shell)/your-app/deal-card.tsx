import { AlertTriangle, CheckCircle2, CircleAlert, XCircle } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Status } from '@/components/data/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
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

export function DealCard({ deal, actions }: { deal: DealRecord; actions?: ReactNode }) {
  const e = deal.evaluation;
  const invoice = e?.plan.find(
    (s): s is Extract<PlanStep, { type: 'kleer-invoice' }> => s.type === 'kleer-invoice',
  );
  const failing = e?.checks.filter((c) => c.status === 'fail') ?? [];
  const passing = e?.checks.filter((c) => c.status !== 'fail') ?? [];
  const showPlan = e && (e.verdict === 'ready' || e.verdict === 'po_missing');
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link href={`/deals/${deal.opportunityId}`} className="font-medium hover:underline">
              {deal.name}
            </Link>
            <div className="text-muted-foreground text-xs">
              {deal.accountName} · {e?.ownerName ?? 'Unknown owner'}
              {e?.billingSystem ? ` · ${e.billingSystem}` : ''}
              {e?.firstPayment
                ? ` · first ${e.billingSystem === 'Stripe' ? 'charge' : 'invoice'} ${formatMoney(e.firstPayment.amount, e.firstPayment.currency)}`
                : ''}
              {e?.arr ? ` · ARR ${formatMoney(e.arr.amount, e.arr.currency)}` : ''}
            </div>
          </div>
          <div className="flex items-center gap-2">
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
      <CardContent className="flex flex-col gap-3">
        {e ? <p className="text-sm">{e.headline}</p> : null}
        {e && failing.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {failing.map((c) => (
              <CheckRow key={c.id} check={c} evaluation={e} />
            ))}
          </ul>
        ) : null}
        {showPlan && invoice ? <InvoicePreview step={invoice} /> : null}
        {showPlan ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground text-xs">
              What approving does ({e.plan.length} steps)
            </summary>
            <ol className="list-decimal pt-2 pl-5 text-sm">
              {e.plan.map((s) => (
                <li key={s.key}>{s.summary}</li>
              ))}
            </ol>
          </details>
        ) : null}
        {e && passing.length > 0 ? (
          <details>
            <summary className="flex cursor-pointer items-center gap-1 text-muted-foreground text-xs">
              <CircleAlert className="size-3" />
              {passing.length} checks passed
              {passing.some((c) => c.status === 'warn') ? ', with warnings' : ''}
            </summary>
            <ul className="flex flex-col gap-2 pt-2">
              {passing.map((c) => (
                <CheckRow key={c.id} check={c} evaluation={e} />
              ))}
            </ul>
          </details>
        ) : null}
        <History deal={deal} />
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
  } as const;
  return <Status value={state.replace('_', ' ')} tone={tone[state]} />;
}
