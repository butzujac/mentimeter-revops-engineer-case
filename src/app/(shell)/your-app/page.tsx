import type { Metadata } from 'next';
import Link from 'next/link';
import { Status } from '@/components/data/status';
import { EmptyState, Page, PageHeader, Section } from '@/components/shell/page';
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
import { loadHistory } from '@/lib/handoff/history';
import { type DealRecord, readHandoff } from '@/lib/handoff/store';
import { approve, approveAllReady, decidePo, recheckEverything } from './actions';
import { DealCard } from './deal-card';

export const metadata: Metadata = { title: 'Hand-off' };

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
      <input type="hidden" name="opportunityId" value={deal.opportunityId} />
      <Input
        name="reason"
        required
        placeholder="Reason (required)"
        className="h-8 w-56"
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

export default async function HandoffPage(props: PageProps<'/your-app'>) {
  const { ok, error } = await props.searchParams;
  const handoff = readHandoff();
  const deals = Object.values(handoff.deals).sort(byFirstEvent);
  const inState = (...states: DealRecord['state'][]) =>
    deals.filter((d) => states.includes(d.state));
  const ready = inState('ready', 'failed');
  const poMissing = inState('po_missing');
  const waitingPo = inState('approved_waiting_po');
  const blocked = inState('blocked', 'unknown');
  const done = inState('done');
  const withdrawn = inState('withdrawn');
  const approvable = ready.filter((d) => d.state === 'ready').length;
  const history = await loadHistory(new Set(deals.map((d) => d.opportunityId)));

  return (
    <Page>
      <PageHeader
        title="Closed Won hand-off"
        description="Every won deal is checked against finance's billing rules as soon as Salesforce sends it. Finance approves what's ready; anything wrong goes back to whoever can fix it in Salesforce."
        actions={
          <form action={recheckEverything}>
            <Button variant="outline" type="submit" disabled={deals.length === 0}>
              Re-check all from Salesforce
            </Button>
          </form>
        }
      />

      {ok || error ? (
        <div
          className={`rounded-md border p-3 text-sm ${error ? 'border-red-500/40 bg-red-500/10' : 'border-emerald-500/40 bg-emerald-500/10'}`}
        >
          {String(error ?? ok)}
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

      <Section
        title="Ready to approve"
        count={ready.length}
        actions={
          <form action={approveAllReady}>
            <Button size="sm" type="submit" disabled={approvable === 0}>
              Approve all {approvable}
            </Button>
          </form>
        }
      >
        <p className="text-muted-foreground text-sm">
          Every check passes. Approving creates the subscription and sends the invoice, or charges
          the card, exactly as listed. Approving twice never bills twice.
        </p>
        {ready.length === 0 ? <EmptyState>Nothing waiting for approval.</EmptyState> : null}
        {ready.map((deal) => (
          <DealCard key={deal.opportunityId} deal={deal} actions={<ApproveButton deal={deal} />} />
        ))}
      </Section>

      <Section title="Missing PO: finance decides" count={poMissing.length}>
        <p className="text-muted-foreground text-sm">
          The only block finance can override. The invoice is ready and held until the PO is on the
          deal. Stall onboarding, or start it on time if that matters more for the customer. Either
          way the invoice goes out by itself, once, when the PO arrives.
        </p>
        {poMissing.length === 0 ? (
          <EmptyState>No deals waiting on a PO decision.</EmptyState>
        ) : null}
        {poMissing.map((deal) => (
          <DealCard key={deal.opportunityId} deal={deal} actions={<PoDecision deal={deal} />} />
        ))}
      </Section>

      <Section title="Approved, waiting on PO" count={waitingPo.length}>
        {waitingPo.length === 0 ? (
          <EmptyState>
            Deals finance has decided on land here. Their invoice goes out when the PO arrives.
          </EmptyState>
        ) : null}
        {waitingPo.map((deal) => (
          <DealCard key={deal.opportunityId} deal={deal} />
        ))}
      </Section>

      <Section title="Blocked: fix in Salesforce" count={blocked.length}>
        <p className="text-muted-foreground text-sm">
          Wrong or missing data. Each block says who can fix it. The deal is checked again as soon
          as Salesforce sends the change.
        </p>
        {blocked.map((deal) => (
          <DealCard key={deal.opportunityId} deal={deal} />
        ))}
      </Section>

      <Section title="Done" count={done.length + history.length}>
        {done.map((deal) => (
          <DealCard key={deal.opportunityId} deal={deal} />
        ))}
        <div className="rounded-lg border">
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
      </Section>

      {withdrawn.length > 0 ? (
        <Section title="Withdrawn" count={withdrawn.length}>
          <p className="text-muted-foreground text-sm">
            Moved out of Closed Won after the event arrived. Nothing is set up.
          </p>
          {withdrawn.map((deal) => (
            <DealCard key={deal.opportunityId} deal={deal} />
          ))}
        </Section>
      ) : null}
    </Page>
  );
}
