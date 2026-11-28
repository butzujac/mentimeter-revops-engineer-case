/**
 * The hand-off app's own state, kept in `db.app.handoff`. Only this app's
 * records live here; the systems' records are read through the connectors.
 */
import { type Db, readDb, updateDb } from '@/lib/db';
import type { SalesforceEventType } from '@/lib/systems/types';
import type { Evaluation, Verdict } from './rules';

/**
 * Before approval a deal's state is the rules' verdict (`unknown` when
 * Salesforce doesn't have it). After finance acts:
 * - `approved_waiting_po`: finance stalled or started onboarding; the invoice
 *   goes out when the PO arrives
 * - `failed`: a step failed while executing; approving again retries
 * - `done`: everything in the plan was carried out
 */
export type DealState = Verdict | 'unknown' | 'approved_waiting_po' | 'failed';

/** Approve (all checks pass), or one of the two missing-PO decisions. */
export type Decision = 'approve' | 'stall' | 'onboard';

export interface Approval {
  at: string;
  by: string;
  decision: Decision;
  reason: string | null;
  /** The deal's billing data when finance decided (decision D10) */
  fingerprint: string;
}

export interface StepRecord {
  key: string;
  summary: string;
  status: 'done' | 'failed';
  at: string;
  /** What happened, e.g. "Created SUB-601" */
  result: string;
  error: string | null;
}

/** IDs the deal now has in each system: the links between them (D4). */
export interface Refs {
  workspaceId?: string;
  subscriptionId?: string;
  /** True when this deal created the subscription (not an add-on update) */
  createdSubscription?: boolean;
  kleerCustomerNumber?: string;
  invoiceNumber?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
}

export interface SlackLogEntry {
  at: string;
  channel: string;
  text: string;
  ok: boolean;
  error: string | null;
}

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
  approval: Approval | null;
  /** Plan steps carried out, by key. A done step is never run again. */
  steps: Record<string, StepRecord>;
  refs: Refs;
  /** Something finance must look at by hand, e.g. a failed card payment */
  attention: string | null;
  slack: { threadTs: string | null; log: SlackLogEntry[] };
  /** PO reminders sent while the deal waits for its PO (D15, D20) */
  reminders: { count: number; lastDate: string | null };
  /** Reminders to fix a blocked deal in Salesforce before it starts */
  blockedReminders: { count: number; lastDate: string | null };
  /**
   * Onboarding is ours to do (the customer gave what we need at signing), so
   * the CSM gets reminders and may delay it; nobody chases the customer.
   */
  onboarding: {
    status: 'pending' | 'started' | 'delayed';
    until: string | null;
    reason: string | null;
    at: string | null;
    reminders: { count: number; lastDate: string | null };
  };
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

export function newDeal(opportunityId: string, name: string, at: string): DealRecord {
  return {
    opportunityId,
    name,
    accountId: null,
    accountName: null,
    stage: null,
    state: 'unknown',
    evaluation: null,
    approval: null,
    steps: {},
    refs: {},
    attention: null,
    slack: { threadTs: null, log: [] },
    reminders: { count: 0, lastDate: null },
    blockedReminders: { count: 0, lastDate: null },
    onboarding: {
      status: 'pending',
      until: null,
      reason: null,
      at: null,
      reminders: { count: 0, lastDate: null },
    },
    firstSeenAt: at,
    lastCheckedAt: at,
    lastTrigger: '',
    events: [],
    duplicateDeliveries: 0,
    transitions: [],
  };
}

export function readHandoff(db: Db = readDb()): HandoffDb {
  const handoff = (db.app.handoff as HandoffDb | undefined) ?? empty();
  // Records saved by an earlier version of the app lack the newer fields.
  for (const [id, deal] of Object.entries(handoff.deals)) {
    handoff.deals[id] = { ...newDeal(id, deal.name, deal.firstSeenAt), ...deal };
  }
  return handoff;
}

export function transition(deal: DealRecord, to: DealState, reason: string, at: string) {
  deal.transitions.push({ at, from: deal.transitions.at(-1)?.to ?? null, to, reason });
  deal.state = to;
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
