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
import { formatDateTime } from '@/lib/format';
import type { DealRecord, DealState } from '@/lib/handoff/store';
import { readHandoff } from '@/lib/handoff/store';
import { recheck, recheckEverything } from './actions';

export const metadata: Metadata = { title: 'Hand-off' };

const STATE_TONE: Record<DealState, 'neutral' | 'muted' | 'bad'> = {
  received: 'neutral',
  withdrawn: 'muted',
  unknown: 'bad',
};

const show = (value: unknown) => (value === null || value === undefined ? 'empty' : String(value));

function firstReplayId(deal: DealRecord) {
  return deal.events[0]?.replayId ?? Number.MAX_SAFE_INTEGER;
}

export default function HandoffPage() {
  const handoff = readHandoff();
  const deals = Object.values(handoff.deals).sort((a, b) => firstReplayId(a) - firstReplayId(b));

  return (
    <Page>
      <PageHeader
        title="Closed Won hand-off"
        description="Deals arrive here when Salesforce sends an event to the webhook. The app re-reads each deal from Salesforce before deciding anything."
        actions={
          <form action={recheckEverything}>
            <Button variant="outline" type="submit" disabled={deals.length === 0}>
              Re-check all from Salesforce
            </Button>
          </form>
        }
      />

      <Section title="Deals" count={deals.length}>
        {deals.length === 0 ? (
          <EmptyState>
            No events received yet. Send them from{' '}
            <Link href="/dev" className="text-primary hover:underline">
              Dev tools
            </Link>
            .
          </EmptyState>
        ) : (
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Deal</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Stage now</TableHead>
                  <TableHead>Events received</TableHead>
                  <TableHead>Last change</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {deals.map((deal) => {
                  const last = deal.transitions.at(-1);
                  return (
                    <TableRow key={deal.opportunityId} className="align-top">
                      <TableCell>
                        <Link
                          href={`/deals/${deal.opportunityId}`}
                          className="font-medium text-sm hover:underline"
                        >
                          {deal.name}
                        </Link>
                        <div className="text-muted-foreground text-xs">{deal.accountName}</div>
                      </TableCell>
                      <TableCell>
                        <Status value={deal.state} tone={STATE_TONE[deal.state]} />
                      </TableCell>
                      <TableCell className="text-sm">{deal.stage ?? 'Not found'}</TableCell>
                      <TableCell>
                        <details>
                          <summary className="cursor-pointer text-sm">
                            {deal.events.map((e) => `#${e.replayId}`).join(', ')}
                            {deal.duplicateDeliveries > 0 ? (
                              <span className="text-muted-foreground text-xs">
                                {' '}
                                · {deal.duplicateDeliveries} duplicate
                                {deal.duplicateDeliveries === 1 ? '' : 's'} ignored
                              </span>
                            ) : null}
                          </summary>
                          <ul className="flex flex-col gap-2 pt-2 text-xs">
                            {deal.events.map((e) => (
                              <li key={e.replayId}>
                                <span className="font-mono">
                                  #{e.replayId} {e.type.replace('opportunity.', '')}
                                </span>{' '}
                                <span className="text-muted-foreground">
                                  {e.changedFields.join(', ')}
                                </span>
                                {e.outcome === 'ignored_write_back' ? (
                                  <div className="text-muted-foreground">
                                    Ignored: only the app's own write-back changed
                                  </div>
                                ) : null}
                                {e.stale.map((s) => (
                                  <div key={s.field} className="text-amber-700 dark:text-amber-400">
                                    Snapshot said {s.field} = {show(s.snapshot)}, Salesforce now
                                    says {show(s.current)}. Used the current value.
                                  </div>
                                ))}
                              </li>
                            ))}
                          </ul>
                        </details>
                      </TableCell>
                      <TableCell className="text-sm">
                        <div>{last?.reason}</div>
                        <div className="text-muted-foreground text-xs">
                          {formatDateTime(last?.at)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <form action={recheck}>
                          <input type="hidden" name="opportunityId" value={deal.opportunityId} />
                          <Button variant="ghost" size="sm" type="submit">
                            Re-check
                          </Button>
                        </form>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </Page>
  );
}
