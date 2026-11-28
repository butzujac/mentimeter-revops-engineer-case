/**
 * The hand-off app's own state, kept in `db.app.handoff`. Only this app's
 * records live here; the systems' records are read through the connectors.
 */
import { type Db, readDb, updateDb } from '@/lib/db';
import type { SalesforceEventType } from '@/lib/systems/types';
import type { Evaluation, Verdict } from './rules';

/**
 * The rules' verdict, or `unknown` when Salesforce doesn't have the deal.
 * Approval and execution add their own states in the next step.
 */
export type DealState = Verdict | 'unknown';

export type EventOutcome = 'processed' | 'ignored_write_back';

export interface ReceivedEvent {
  replayId: number;
  type: SalesforceEventType;
  occurredAt: string;
  receivedAt: string;
  changedFields: string[];
  outcome: EventOutcome;
  /** Fields where the event's snapshot no longer matches Salesforce now */
  stale: { field: string; snapshot: unknown; current: unknown }[];
}

export interface Transition {
  at: string;
  from: DealState | null;
  to: DealState;
  reason: string;
}

export interface DealRecord {
  opportunityId: string;
  name: string;
  accountId: string | null;
  accountName: string | null;
  /** Stage in Salesforce the last time the app looked */
  stage: string | null;
  state: DealState;
  /** The rules' latest result: checks, plan and fingerprint */
  evaluation: Evaluation | null;
  firstSeenAt: string;
  lastCheckedAt: string;
  lastTrigger: string;
  events: ReceivedEvent[];
  /** Deliveries of an event the app had already processed */
  duplicateDeliveries: number;
  transitions: Transition[];
}

export interface HandoffDb {
  /** Every replayId the app has handled, so a redelivery does nothing */
  processedReplayIds: number[];
  deals: Record<string, DealRecord>;
}

const empty = (): HandoffDb => ({ processedReplayIds: [], deals: {} });

export function readHandoff(db: Db = readDb()): HandoffDb {
  return (db.app.handoff as HandoffDb | undefined) ?? empty();
}

/**
 * Changes the hand-off state. Never call a connector inside `change`: the
 * mocks write to the same database, and their writes would be overwritten.
 */
export function updateHandoff<T>(change: (handoff: HandoffDb) => T): T {
  return updateDb((db) => {
    const handoff = readHandoff(db);
    const result = change(handoff);
    db.app.handoff = handoff;
    return result;
  });
}
