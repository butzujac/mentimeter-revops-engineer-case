import {
  Ban,
  CheckCheck,
  CheckCircle2,
  FileWarning,
  Hourglass,
  ShieldAlert,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';
import { Status } from '@/components/data/status';
import { EmptyState, Page, PageHeader } from '@/components/shell/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDate, formatMoney } from '@/lib/format';
import { type HistoryDeal, loadHistory } from '@/lib/handoff/history';
import { checkIntegrity, type IntegrityReport } from '@/lib/handoff/integrity';
import { onboardingPlan, reminderPlan } from '@/lib/handoff/reminders';
import { type DealRecord, readHandoff } from '@/lib/handoff/store';
import { cn } from '@/lib/utils';
import {
  approve,
  approveAllReady,
  decidePo,
  onboarding,
  recheckEverything,
  sendReminders,
} from './actions';
import { DealCard } from './deal-card';

export const metadata: Metadata = { title: 'Hand-off' };

type View = 'ready' | 'po' | 'waiting' | 'blocked' | 'done' | 'withdrawn';

const VIEWS: {
  id: View;
  label: string;
  hint: string;
  icon: ComponentType<{ className?: string }>;
  states: DealRecord['state'][];
}[] = [
  {
    id: 'ready',
    label: 'Ready to approve',
    hint: 'Every check passes. Approving sets up the customer and sends the invoice, or charges the card, exactly as listed. Approving twice never bills twice.',
    icon: CheckCircle2,
    states: ['ready', 'failed'],
  },
  {
    id: 'po',
    label: 'Missing PO',
    hint: 'The only block finance can override. The invoice is prepared and held. Stall onboarding, or start it on time if that matters more for the customer. Either way the invoice goes out by itself, once, when the PO arrives.',
    icon: FileWarning,
    states: ['po_missing'],
  },
  {
    id: 'waiting',
    label: 'Approved, waiting on PO',
    hint: 'Finance has decided. The invoice is created and sent automatically when the PO is on the deal. Reminders go to #finance-billing every other day, daily in the last week, escalated after the start date.',
    icon: Hourglass,
    states: ['approved_waiting_po'],
  },
  {
    id: 'blocked',
    label: 'Blocked',
    hint: 'Wrong or missing data in Salesforce. Nothing is set up or invoiced until it is fixed there. Each block says who fixes it and where; reminders count down to the contract start, and finance hears if it passes. The deal is checked again as soon as Salesforce sends the change.',
    icon: Ban,
    states: ['blocked', 'unknown'],
  },
  {
    id: 'done',
    label: 'Done',
    hint: 'Set up and billed, by this app or before it. Older deals are checked against their invoice, with payment status.',
    icon: CheckCheck,
    states: ['done'],
  },
  {
    id: 'withdrawn',
    label: 'Withdrawn',
    hint: 'Moved out of Closed Won after Salesforce sent it. Nothing is set up.',
    icon: Undo2,
    states: ['withdrawn'],
  },
];

function byFirstEvent(a: DealRecord, b: DealRecord) {
  return (a.events[0]?.replayId ?? 1e9) - (b.events[0]?.replayId ?? 1e9);
}

const PAYMENT_TONE = {
  paid: 'good',
  sent: 'neutral',
  overdue: 'bad',
  draft: 'warn',
  past_due: 'bad',
  unknown: 'muted',
} as const;

const ViewInput = ({ view }: { view: View }) => <input type="hidden" name="view" value={view} />;

function ApproveButton({ deal }: { deal: DealRecord }) {
  const card = deal.evaluation?.billingSystem === 'Stripe';
  const label =
    deal.state === 'failed'
      ? 'Retry'
      : card
        ? 'Approve and charge card'
        : 'Approve and send invoice';
  return (
    <form action={approve}>
      <ViewInput view="ready" />
      <input type="hidden" name="opportunityId" value={deal.opportunityId} />
      <Button size="sm" type="submit">
        {label}
      </Button>
    </form>
  );
}

function PoDecision({ deal }: { deal: DealRecord }) {
  return (
    <form action={decidePo} className="flex flex-wrap items-center gap-2">
      <ViewInput view="waiting" />
      <input type="hidden" name="opportunityId" value={deal.opportunityId} />
      <Input
        name="reason"
        required
        placeholder="Reason (required)"
        className="h-8 w-48"
        aria-label="Reason for the decision"
      />
      <Button size="sm" variant="outline" type="submit" name="decision" value="stall">
        Stall onboarding
      </Button>
      <Button size="sm" type="submit" name="decision" value="onboard">
        Start onboarding anyway
      </Button>
    </form>
  );
}

function RemindersButton({ view, count }: { view: View; count: number }) {
  return (
    <form action={sendReminders}>
      <ViewInput view={view} />
      <Button
        size="sm"
        variant="outline"
        type="submit"
        disabled={count === 0}
        title="PO reminders to #finance-billing; fix and onboarding reminders to the deal's #closed-won thread"
      >
        Run reminders ({count})
      </Button>
    </form>
  );
}

/** New customer, set up, onboarding not started: the CSM starts or delays it. */
function OnboardingControls({ deal, view }: { deal: DealRecord; view: View }) {
  const live =
    deal.evaluation?.dealType === 'New' &&
    deal.refs.subscriptionId &&
    deal.onboarding.status !== 'started' &&
    (deal.state === 'done' ||
      (deal.state === 'approved_waiting_po' && deal.approval?.decision === 'onboard'));
  if (!live) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={onboarding}>
        <ViewInput view={view} />
        <input type="hidden" name="opportunityId" value={deal.opportunityId} />
        <input type="hidden" name="action" value="start" />
        <Button size="sm" type="submit">
          Onboarding started
        </Button>
      </form>
      <form action={onboarding} className="flex flex-wrap items-center gap-2">
        <ViewInput view={view} />
        <input type="hidden" name="opportunityId" value={deal.opportunityId} />
        <input type="hidden" name="action" value="delay" />
        <Input type="date" name="until" required className="h-8 w-36" aria-label="Delay until" />
        <Input
          name="reason"
          required
          placeholder="Why delay?"
          className="h-8 w-36"
          aria-label="Reason for the delay"
        />
        <Button size="sm" variant="outline" type="submit">
          Delay
        </Button>
      </form>
    </div>
  );
}

function Integrity({ report }: { report: IntegrityReport }) {
  const clean = report.duplicates.length === 0;
  const Icon = clean ? ShieldCheck : ShieldAlert;
  return (
    <div
      className={cn(
        'flex gap-2 rounded-lg border p-3 text-sm',
        clean ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-red-500/40 bg-red-500/10',
      )}
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', clean ? 'text-emerald-600' : 'text-red-600')} />
      <div>
        <span className="font-medium">
          Duplicate check: {clean ? 'none found' : `${report.duplicates.length} found`}
        </span>
        <span className="text-muted-foreground">
          {' '}
          · read from the systems: {report.invoices} invoices in Kleer, {report.cardSubscriptions}{' '}
          card subscriptions in Stripe, {report.subscriptions} new subscriptions in the admin app,{' '}
          {report.slackMessages} Slack messages
        </span>
        {report.duplicates.map((d) => (
          <div key={d} className="text-red-700">
            {d}
          </div>
        ))}
      </div>
    </div>
  );
}

function HistoryTable({ history }: { history: HistoryDeal[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Set up before this app</TableHead>
            <TableHead>Subscription</TableHead>
            <TableHead>Invoice</TableHead>
            <TableHead>Payment</TableHead>
            <TableHead>Checked against the deal</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {history.map((h) => (
            <TableRow key={h.opportunity.Id} className="align-top">
              <TableCell>
                <Link href={`/deals/${h.opportunity.Id}`} className="text-sm hover:underline">
                  {h.opportunity.Name}
                </Link>
              </TableCell>
              <TableCell className="text-sm">{h.subscriptionId}</TableCell>
              <TableCell className="text-sm">
                {h.invoice ? (
                  <>
                    {h.invoice.invoiceNumber} ·{' '}
                    {formatMoney(h.invoice.totalAmount, h.invoice.currency)}
                    <div className="text-muted-foreground text-xs">
                      due {formatDate(h.invoice.dueDate)}
                    </div>
                    {h.credited.map((c) => (
                      <div key={c.invoiceNumber} className="text-muted-foreground text-xs">
                        {c.type === 'credit_note'
                          ? `Credit note ${c.invoiceNumber}`
                          : `Replaces ${c.invoiceNumber} (credited)`}
                      </div>
                    ))}
                  </>
                ) : (
                  'None'
                )}
              </TableCell>
              <TableCell>
                <Status value={h.payment} tone={PAYMENT_TONE[h.payment]} />
              </TableCell>
              <TableCell className="text-sm">
                {h.problems.length === 0 ? (
                  <span className="text-muted-foreground">Matches</span>
                ) : (
                  h.problems.map((p) => <div key={p}>{p}</div>)
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export default async function HandoffPage(props: PageProps<'/your-app'>) {
  const params = await props.searchParams;
  const ok = typeof params.ok === 'string' ? params.ok : null;
  const error = typeof params.error === 'string' ? params.error : null;
  const deals = Object.values(readHandoff().deals).sort(byFirstEvent);
  const [history, integrity] = await Promise.all([
    loadHistory(new Set(deals.map((d) => d.opportunityId))),
    checkIntegrity(deals),
  ]);
  const inView = (id: View) =>
    deals.filter((d) => VIEWS.find((v) => v.id === id)?.states.includes(d.state));
  const count = (id: View) => inView(id).length + (id === 'done' ? history.length : 0);
  const requested = VIEWS.find((v) => v.id === params.view)?.id;
  const view: View =
    requested ??
    (['ready', 'po', 'waiting', 'blocked', 'done'] as View[]).find((v) => count(v) > 0) ??
    'ready';
  const current = VIEWS.find((v) => v.id === view) ?? VIEWS[0];
  const shown = inView(view);
  const reminders = [
    ...deals.map((d) => reminderPlan(d)),
    ...deals.map((d) => onboardingPlan(d)),
  ].filter((p) => p !== null);
  const approvable = shown.filter((d) => d.state === 'ready').length;

  let actions: ReactNode = null;
  if (view === 'ready') {
    actions = (
      <form action={approveAllReady}>
        <ViewInput view="done" />
        <Button size="sm" type="submit" disabled={approvable === 0}>
          Approve all {approvable}
        </Button>
      </form>
    );
  }

  return (
    <Page>
      <PageHeader
        title="Closed Won hand-off"
        description="Every won deal is checked against finance's billing rules as soon as Salesforce sends it. Finance approves what's ready; anything wrong goes back to whoever can fix it in Salesforce."
        actions={
          <div className="flex flex-wrap gap-2">
            <RemindersButton view={view} count={reminders.length} />
            <form action={recheckEverything}>
              <Button variant="outline" size="sm" type="submit" disabled={deals.length === 0}>
                Re-check all from Salesforce
              </Button>
            </form>
          </div>
        }
      />

      {deals.length > 0 ? <Integrity report={integrity} /> : null}

      {ok || error ? (
        <div
          className={cn(
            'rounded-md border p-3 text-sm',
            error ? 'border-red-500/40 bg-red-500/10' : 'border-emerald-500/40 bg-emerald-500/10',
          )}
        >
          {error ?? ok}
        </div>
      ) : null}

      {deals.length === 0 ? (
        <EmptyState>
          No deals received yet. Send Salesforce's events from{' '}
          <Link href="/dev" className="text-primary hover:underline">
            Dev tools
          </Link>
          .
        </EmptyState>
      ) : null}

      <div className="grid items-start gap-6 md:grid-cols-[13rem_minmax(0,1fr)]">
        <nav className="flex flex-row flex-wrap gap-1 md:sticky md:top-4 md:flex-col">
          {VIEWS.map((v) => {
            const n = count(v.id);
            const active = v.id === view;
            return (
              <Link
                key={v.id}
                href={`/your-app?view=${v.id}`}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
                  active ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
                  n === 0 && !active && 'text-muted-foreground',
                )}
              >
                <v.icon className="size-4 shrink-0" />
                <span className="flex-1">{v.label}</span>
                <span
                  className={cn(
                    'rounded-full px-2 text-xs tabular-nums',
                    active ? 'bg-primary-foreground/20' : 'border',
                  )}
                >
                  {n}
                </span>
              </Link>
            );
          })}
        </nav>

        <section className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-medium text-base">{current.label}</h2>
              <p className="max-w-2xl text-muted-foreground text-sm">{current.hint}</p>
            </div>
            {actions}
          </div>
          {shown.length === 0 && !(view === 'done' && history.length > 0) ? (
            <EmptyState>Nothing here right now.</EmptyState>
          ) : null}
          {shown.map((deal) => (
            <DealCard
              key={deal.opportunityId}
              deal={deal}
              reminder={reminderPlan(deal)}
              onboardingReminder={onboardingPlan(deal)}
              actions={
                deal.state === 'ready' || deal.state === 'failed' ? (
                  <ApproveButton deal={deal} />
                ) : deal.state === 'po_missing' ? (
                  <PoDecision deal={deal} />
                ) : (
                  <OnboardingControls deal={deal} view={view} />
                )
              }
            />
          ))}
          {view === 'done' && history.length > 0 ? <HistoryTable history={history} /> : null}
        </section>
      </div>
    </Page>
  );
}
