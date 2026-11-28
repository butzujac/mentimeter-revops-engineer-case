/**
 * Turns Salesforce events into hand-off state.
 *
 * An event is a trigger, not the data: the app re-reads the deal from every
 * system as it is now and runs the rules on that. Snapshots go stale
 * (Halden's closed_won snapshot says 30 licences, the deal has 35), and
 * re-reading makes duplicates and out-of-order delivery harmless.
 */
import { now } from '@/lib/clock';
import type { SalesforceEvent } from '@/lib/systems/types';
import { loadContext } from './context';
import { type DealContext, evaluate } from './rules';
import {
  type DealRecord,
  type DealState,
  type ReceivedEvent,
  readHandoff,
  updateHandoff,
} from './store';

/** Fields the app writes back to Salesforce. Their echo events are ignored. */
export const WRITE_BACK_FIELDS = new Set(['Subscription_ID__c', 'Invoice_Number__c']);

/** Billing fields compared between an event's snapshot and Salesforce now. */
const COMPARED_FIELDS = [
  'StageName',
  'Amount',
  'Number_of_Licenses__c',
  'Total_Licenses__c',
  'Discount__c',
  'Discount_Approval__c',
  'Payment_Method__c',
  'PO_Number__c',
  'Start_Date__c',
  'End_Date__c',
] as const;

export type IngestOutcome = 'processed' | 'duplicate' | 'ignored_write_back';

export interface IngestResult {
  outcome: IngestOutcome;
  opportunityId: string;
  state: DealState | null;
}

/** Records what the app now knows about a deal. Pure: no connector calls. */
function applyContext(
  deals: Record<string, DealRecord>,
  opportunityId: string,
  fallbackName: string,
  context: DealContext | null,
  trigger: string,
  at: string,
): DealRecord {
  const evaluation = context ? evaluate(context) : null;
  const state: DealState = evaluation?.verdict ?? 'unknown';
  const deal: DealRecord = deals[opportunityId] ?? {
    opportunityId,
    name: fallbackName,
    accountId: null,
    accountName: null,
    stage: null,
    state,
    evaluation: null,
    firstSeenAt: at,
    lastCheckedAt: at,
    lastTrigger: trigger,
    events: [],
    duplicateDeliveries: 0,
    transitions: [],
  };
  deals[opportunityId] = deal;
  if (context) {
    deal.name = context.opportunity.Name;
    deal.accountId = context.opportunity.AccountId;
    deal.stage = context.opportunity.StageName;
    deal.accountName = context.account?.Name ?? null;
  }
  const reason = `${trigger}: ${evaluation?.headline ?? 'the opportunity does not exist in Salesforce'}`;
  const last = deal.transitions.at(-1);
  const changed = deal.evaluation?.headline !== evaluation?.headline;
  if (!last || last.to !== state || changed) {
    deal.transitions.push({ at, from: last?.to ?? null, to: state, reason });
  }
  deal.state = state;
  deal.evaluation = evaluation;
  deal.lastCheckedAt = at;
  deal.lastTrigger = trigger;
  return deal;
}

function staleFields(event: SalesforceEvent, context: DealContext | null): ReceivedEvent['stale'] {
  const opportunity = context?.opportunity;
  if (!opportunity) return [];
  return COMPARED_FIELDS.filter(
    (field) => JSON.stringify(event.opportunity[field]) !== JSON.stringify(opportunity[field]),
  ).map((field) => ({
    field,
    snapshot: event.opportunity[field],
    current: opportunity[field],
  }));
}

/** Handles one delivery of a Salesforce event. Safe to call any number of times. */
export async function ingestEvent(event: SalesforceEvent): Promise<IngestResult> {
  const { replayId, opportunityId } = event;
  const at = now().toISOString();

  if (readHandoff().processedReplayIds.includes(replayId)) {
    const state = updateHandoff((handoff) => {
      const deal = handoff.deals[opportunityId];
      if (deal) deal.duplicateDeliveries += 1;
      return deal?.state ?? null;
    });
    return { outcome: 'duplicate', opportunityId, state };
  }

  const ownWriteBack =
    event.type === 'opportunity.updated' &&
    event.changedFields.length > 0 &&
    event.changedFields.every((field) => WRITE_BACK_FIELDS.has(field));

  // Connector calls happen before the state update, never inside it.
  const context = ownWriteBack ? null : await loadContext(opportunityId);

  return updateHandoff((handoff): IngestResult => {
    const existing = handoff.deals[opportunityId];
    if (handoff.processedReplayIds.includes(replayId)) {
      return { outcome: 'duplicate', opportunityId, state: existing?.state ?? null };
    }
    handoff.processedReplayIds.push(replayId);
    const received: ReceivedEvent = {
      replayId,
      type: event.type,
      occurredAt: event.occurredAt,
      receivedAt: at,
      changedFields: event.changedFields,
      outcome: ownWriteBack ? 'ignored_write_back' : 'processed',
      stale: staleFields(event, context),
    };
    if (ownWriteBack) {
      existing?.events.push(received);
      return { outcome: 'ignored_write_back', opportunityId, state: existing?.state ?? null };
    }
    const deal = applyContext(
      handoff.deals,
      opportunityId,
      event.opportunity.Name,
      context,
      `Event #${replayId} ${event.type.replace('opportunity.', '')}`,
      at,
    );
    deal.events.push(received);
    deal.events.sort((a, b) => a.replayId - b.replayId);
    return { outcome: 'processed', opportunityId, state: deal.state };
  });
}

/**
 * Re-reads a deal from every system without an event. Account fields (VAT,
 * invoice email, PO required) never publish events, so this is how a fix there
 * is picked up.
 */
export async function recheckDeal(opportunityId: string): Promise<DealRecord> {
  const context = await loadContext(opportunityId);
  const at = now().toISOString();
  return updateHandoff((handoff) => {
    const name = handoff.deals[opportunityId]?.name ?? opportunityId;
    return applyContext(handoff.deals, opportunityId, name, context, 'Re-check', at);
  });
}

export async function recheckAll(): Promise<void> {
  for (const id of Object.keys(readHandoff().deals)) {
    await recheckDeal(id);
  }
}
