/**
 * Turns Salesforce events into hand-off state.
 *
 * An event is a trigger, not the data: the app re-reads the opportunity and
 * its account as they are now and evaluates that. Snapshots go stale (Halden's
 * closed_won snapshot says 30 licences, the deal has 35), and re-reading makes
 * duplicates and out-of-order delivery harmless.
 */
import { now } from '@/lib/clock';
import { ConnectorError, salesforce } from '@/lib/connectors';
import type {
  SalesforceAccount,
  SalesforceEvent,
  SalesforceOpportunity,
} from '@/lib/systems/types';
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

export interface Current {
  opportunity: SalesforceOpportunity | null;
  account: SalesforceAccount | null;
}

export type IngestOutcome = 'processed' | 'duplicate' | 'ignored_write_back';

export interface IngestResult {
  outcome: IngestOutcome;
  opportunityId: string;
  state: DealState | null;
}

const notFound = (error: unknown) => {
  if (error instanceof ConnectorError && error.status === 404) return null;
  throw error;
};

/** The opportunity and its account as Salesforce has them now. */
export async function loadCurrent(opportunityId: string): Promise<Current> {
  const opportunity = await salesforce.getOpportunity(opportunityId).catch(notFound);
  const account = opportunity
    ? await salesforce.getAccount(opportunity.AccountId).catch(notFound)
    : null;
  return { opportunity, account };
}

function stateOf(current: Current): DealState {
  if (!current.opportunity) return 'unknown';
  return current.opportunity.StageName === 'Closed Won' ? 'received' : 'withdrawn';
}

function stateReason(current: Current, trigger: string): string {
  const stage = current.opportunity?.StageName;
  if (!current.opportunity) return `${trigger}: the opportunity does not exist in Salesforce`;
  if (stage === 'Closed Won') return `${trigger}: Closed Won in Salesforce`;
  return `${trigger}: Salesforce now says ${stage}`;
}

/** Records what the app now knows about a deal. Pure: no connector calls. */
function applyCurrent(
  deals: Record<string, DealRecord>,
  opportunityId: string,
  fallbackName: string,
  current: Current,
  trigger: string,
  at: string,
): DealRecord {
  const state = stateOf(current);
  const deal: DealRecord = deals[opportunityId] ?? {
    opportunityId,
    name: fallbackName,
    accountId: null,
    accountName: null,
    stage: null,
    state,
    firstSeenAt: at,
    lastCheckedAt: at,
    lastTrigger: trigger,
    events: [],
    duplicateDeliveries: 0,
    transitions: [],
  };
  deals[opportunityId] = deal;
  if (current.opportunity) {
    deal.name = current.opportunity.Name;
    deal.accountId = current.opportunity.AccountId;
    deal.stage = current.opportunity.StageName;
  }
  if (current.account) deal.accountName = current.account.Name;
  deal.lastCheckedAt = at;
  deal.lastTrigger = trigger;
  const last = deal.transitions.at(-1);
  if (!last || last.to !== state) {
    deal.transitions.push({
      at,
      from: last?.to ?? null,
      to: state,
      reason: stateReason(current, trigger),
    });
  }
  deal.state = state;
  return deal;
}

function staleFields(event: SalesforceEvent, current: Current): ReceivedEvent['stale'] {
  const opportunity = current.opportunity;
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
  const current = ownWriteBack ? null : await loadCurrent(opportunityId);

  return updateHandoff((handoff) => {
    if (handoff.processedReplayIds.includes(replayId)) {
      return {
        outcome: 'duplicate',
        opportunityId,
        state: handoff.deals[opportunityId]?.state ?? null,
      };
    }
    handoff.processedReplayIds.push(replayId);
    const received: ReceivedEvent = {
      replayId,
      type: event.type,
      occurredAt: event.occurredAt,
      receivedAt: at,
      changedFields: event.changedFields,
      outcome: ownWriteBack ? 'ignored_write_back' : 'processed',
      stale: current ? staleFields(event, current) : [],
    };
    if (!current) {
      handoff.deals[opportunityId]?.events.push(received);
      return {
        outcome: 'ignored_write_back',
        opportunityId,
        state: handoff.deals[opportunityId]?.state ?? null,
      };
    }
    const deal = applyCurrent(
      handoff.deals,
      opportunityId,
      event.opportunity.Name,
      current,
      `Event #${replayId} ${event.type.replace('opportunity.', '')}`,
      at,
    );
    deal.events.push(received);
    deal.events.sort((a, b) => a.replayId - b.replayId);
    return { outcome: 'processed', opportunityId, state: deal.state };
  });
}

/**
 * Re-reads a deal from Salesforce without an event. Account fields (VAT,
 * invoice email, PO required) never publish events, so this is how a fix there
 * is picked up.
 */
export async function recheckDeal(opportunityId: string): Promise<DealRecord> {
  const current = await loadCurrent(opportunityId);
  const at = now().toISOString();
  return updateHandoff((handoff) => {
    const name = handoff.deals[opportunityId]?.name ?? opportunityId;
    return applyCurrent(handoff.deals, opportunityId, name, current, 'Manual re-check', at);
  });
}

export async function recheckAll(): Promise<void> {
  for (const id of Object.keys(readHandoff().deals)) {
    await recheckDeal(id);
  }
}
