import type { Metadata } from 'next';
import Link from 'next/link';
import { Status } from '@/components/data/status';
import { EmptyState, Page, PageHeader, Section } from '@/components/shell/page';
import { Button } from '@/components/ui/button';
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
import { recheckEverything } from './actions';
import { DealCard } from './deal-card';

export const metadata: Metadata = { title: 'Hand-off' };

const NEXT_STEP = 'Wired up in the next build step';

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

export default async function HandoffPage() {
  const handoff = readHandoff();
  const deals = Object.values(handoff.deals).sort(byFirstEvent);
  const inState = (...states: DealRecord['state'][]) =>
    deals.filter((d) => states.includes(d.state));
  const ready = inState('ready');
  const poMissing = inState('po_missing');
  const blocked = inState('blocked', 'unknown');
  const done = inState('done');
  const withdrawn = inState('withdrawn');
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
          <Button size="sm" disabled title={NEXT_STEP}>
            Approve all {ready.length}
          </Button>
        }
      >
        <p className="text-muted-foreground text-sm">
          Every check passes. Approving creates the subscription and sends the invoice, or charges
          the card, exactly as listed.
        </p>
        {ready.map((deal) => (
          <DealCard
            key={deal.opportunityId}
            deal={deal}
            actions={
              <Button size="sm" disabled title={NEXT_STEP}>
                {deal.evaluation?.billingSystem === 'Stripe'
                  ? 'Approve and charge card'
                  : 'Approve and send invoice'}
              </Button>
            }
          />
        ))}
      </Section>

      <Section title="Missing PO: finance decides" count={poMissing.length}>
        <p className="text-muted-foreground text-sm">
          The only block finance can override. The invoice is ready and held until the PO is on the
          deal. Stall onboarding, or start it on time if that matters more for the customer. Either
          way the invoice goes out by itself when the PO arrives.
        </p>
        {poMissing.length === 0 ? <EmptyState>No deals waiting on a PO.</EmptyState> : null}
        {poMissing.map((deal) => (
          <DealCard
            key={deal.opportunityId}
            deal={deal}
            actions={
              <>
                <Button size="sm" variant="outline" disabled title={NEXT_STEP}>
                  Stall onboarding
                </Button>
                <Button size="sm" disabled title={NEXT_STEP}>
                  Start onboarding anyway
                </Button>
              </>
            }
          />
        ))}
      </Section>

      <Section title="Approved, waiting on PO" count={0}>
        <EmptyState>
          Deals finance has decided on land here. Their invoice goes out when the PO arrives.
        </EmptyState>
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
