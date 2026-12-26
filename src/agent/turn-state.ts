/**
 * What: The one rule for ending a pending approval when the user says something else.
 * Why: Any turn that is not an explicit "yes" to the preview shown in the previous turn retires
 *      that preview, its amount, the high-value second question and other pending one-turn actions.
 *      The agent loop and the planner path both use this, so a planning message can never leave an
 *      old preview armed for the next "yes". A stated spending limit is kept (a task-level setting).
 * Called by: src/agent/loop.ts, src/app/api/chat/route.ts.
 */
import type { AgentSessionState } from './types';

export function retirePendingApproval(prev: AgentSessionState): AgentSessionState {
  const state: AgentSessionState = { ...prev };
  state.previewConfirmationId = null;
  state.previewShownInPriorTurn = false;
  state.highValueAskedInPriorTurn = false;
  state.previewRequiresHighValueAck = false;
  state.previewTotalInr = null;
  delete state.pendingAlternative;
  delete state.pendingQuantity;
  state.awaitingClarification = false;
  return state;
}
