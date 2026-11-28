/**
 * Keeps a deal's state in step with Salesforce, before and after finance acts.
 *
 * Before approval the state is the rules' verdict. After approval (decision
 * D10), the deal keeps its approval only while its billing data is unchanged:
 * - a missing-PO deal whose PO arrives is ready to complete by itself (D13)
 * - any other change, or a new block, sends it back to finance
 * - a change after it was billed is flagged; a sent invoice is never edited
 */
import { now } from '@/lib/clock';
import { loadContext } from './context';
import { type DealContext, evaluate } from './rules';
import { type DealRecord, type DealState, newDeal, transition, updateHandoff } from './store';

export interface TrackResult {
  deal: DealRecord;
  isNew: boolean;
  /** The PO arrived on a deal finance already decided on: send the invoice */
  completeAfterPo: boolean;
  /** Finance's decision no longer holds: why */
  droppedApproval: string | null;
  /**
   * A blocked or missing-PO deal finance hadn't acted on is now approvable,
   * and what was fixed. Finance is told, so nothing waits on a page refresh.
   */
  nowReady: string[] | null;
}

function stepsDone(deal: DealRecord): string[] {
  return Object.values(deal.steps)
    .filter((s) => s.status === 'done')
    .map((s) => s.result);
}

/** Records what the app now knows about a deal. Pure: no connector calls. */
export function applyContext(
  deals: Record<string, DealRecord>,
  opportunityId: string,
  fallbackName: string,
  context: DealContext | null,
  trigger: string,
  at: string,
): TrackResult {
  const isNew = !deals[opportunityId];
  const deal = deals[opportunityId] ?? newDeal(opportunityId, fallbackName, at);
  deals[opportunityId] = deal;
  deal.lastCheckedAt = at;
  deal.lastTrigger = trigger;
  const result: TrackResult = {
    deal,
    isNew,
    completeAfterPo: false,
    droppedApproval: null,
    nowReady: null,
  };

  if (context) {
    context.handledByApp = deal.approval !== null;
    deal.name = context.opportunity.Name;
    deal.accountId = context.opportunity.AccountId;
    deal.stage = context.opportunity.StageName;
    deal.accountName = context.account?.Name ?? null;
  }
  const evaluation = context ? evaluate(context) : null;
  const previous = deal.evaluation;
  deal.evaluation = evaluation;

  if (!evaluation) {
    if (deal.state !== 'unknown') {
      transition(deal, 'unknown', `${trigger}: the opportunity does not exist in Salesforce`, at);
    }
    return result;
  }

  const approval = deal.approval;
  if (approval && deal.state === 'done') {
    // Billed already. Never edit a sent invoice: flag it for finance (P4).
    if (evaluation.verdict === 'withdrawn') {
      deal.attention = `Reopened in Salesforce after it was billed (${stepsDone(deal).join('; ')}). Finance must credit or cancel by hand.`;
      transition(deal, 'withdrawn', `${trigger}: ${evaluation.headline}`, at);
    } else if (evaluation.fingerprint !== approval.fingerprint) {
      deal.attention =
        'Changed in Salesforce after it was billed. Credit the invoice in full and send a new one.';
    }
    return result;
  }

  if (approval) {
    const changed = evaluation.fingerprint !== approval.fingerprint;
    const stillValid =
      !changed && (evaluation.verdict === 'ready' || evaluation.verdict === 'po_missing');
    if (!stillValid) {
      const why = changed ? 'the billing data changed after finance decided' : evaluation.headline;
      deal.approval = null;
      const done = stepsDone(deal);
      if (done.length > 0) {
        deal.attention = `Already carried out before the change: ${done.join('; ')}. Check these still fit.`;
      }
      transition(
        deal,
        evaluation.verdict,
        `${trigger}: back to finance, ${why}. ${evaluation.headline}`,
        at,
      );
      result.droppedApproval = why;
      return result;
    }
    if (deal.state === 'approved_waiting_po' && evaluation.verdict === 'ready') {
      result.completeAfterPo = true;
    }
    return result;
  }

  const state: DealState = evaluation.verdict;
  if (!isNew && state === 'ready' && (deal.state === 'blocked' || deal.state === 'po_missing')) {
    const fixed = (previous?.checks ?? [])
      .filter((c) => c.status === 'fail')
      .map((c) => {
        const now = evaluation.checks.find((n) => n.id === c.id);
        return now ? `${c.label}: ${now.message}` : `${c.label} fixed`;
      });
    result.nowReady = fixed;
  }
  if (deal.state !== state || previous?.headline !== evaluation.headline || isNew) {
    transition(deal, state, `${trigger}: ${evaluation.headline}`, at);
  }
  return result;
}

/** Re-reads a deal from every system and updates its state. */
export async function refreshDeal(
  opportunityId: string,
  trigger: string,
  fallbackName = opportunityId,
): Promise<TrackResult> {
  const context = await loadContext(opportunityId);
  const at = now().toISOString();
  return updateHandoff((handoff) =>
    applyContext(
      handoff.deals,
      opportunityId,
      handoff.deals[opportunityId]?.name ?? fallbackName,
      context,
      trigger,
      at,
    ),
  );
}
