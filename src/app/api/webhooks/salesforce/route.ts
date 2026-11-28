/**
 * Salesforce calls this URL for every Closed Won event. The Dev tools page
 * stands in for Salesforce and sends the events here.
 *
 * Each delivery is handled idempotently (see src/lib/handoff/ingest.ts): a
 * repeated replayId does nothing, and the deal is evaluated as Salesforce has
 * it now, not as the event's snapshot says.
 */
import { ingestEvent } from '@/lib/handoff/ingest';
import type { SalesforceEvent } from '@/lib/systems/types';

const TYPES = new Set(['opportunity.closed_won', 'opportunity.updated', 'opportunity.reopened']);

function isEvent(value: unknown): value is SalesforceEvent {
  const e = value as Partial<SalesforceEvent> | null;
  return (
    typeof e?.replayId === 'number' &&
    typeof e.opportunityId === 'string' &&
    typeof e.type === 'string' &&
    TYPES.has(e.type) &&
    Array.isArray(e.changedFields) &&
    typeof e.opportunity === 'object' &&
    e.opportunity !== null
  );
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!isEvent(body)) {
    return Response.json({ error: 'Not a Salesforce opportunity event' }, { status: 400 });
  }
  try {
    const result = await ingestEvent(body);
    console.log(
      `[webhook] #${body.replayId} ${body.type} for ${body.opportunity.Name}: ${result.outcome}`,
    );
    return Response.json(result, { status: 200 });
  } catch (error) {
    // A 5xx tells Salesforce to deliver the event again later.
    console.error('[webhook]', error);
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 500 });
  }
}
