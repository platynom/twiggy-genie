'use client';

/**
 * What: Renders Genie chat messages, safety receipt pills, and collapsible MCP tool traces.
 * Why: Separates presentation logic from SSE streaming state in ChatPage.
 * Called by: src/app/chat/page.tsx.
 */

import type { RefObject } from 'react';
import { AssistantSawPanel, WhyThisPanel } from './PreviewPanels';
import { TOOL_LABELS, type ChatMsg } from './types';

interface MessageFeedProps {
  messages: ChatMsg[];
  expandedTrace: Record<string, boolean>;
  onToggleTrace: (msgId: string) => void;
  onShowRestaurantText: (restaurantId: string) => void;
  endRef: RefObject<HTMLDivElement | null>;
}

export function MessageFeed({ messages, expandedTrace, onToggleTrace, onShowRestaurantText, endRef }: MessageFeedProps) {
  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4">
      {messages.map((m) => (
        <div
          key={m.id}
          className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
        >
          <div
            className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-4 py-2.5 text-sm ${
              m.role === 'user'
                ? 'bg-amber-500 font-medium text-slate-950'
                : m.role === 'status'
                  ? 'border border-emerald-500/30 bg-emerald-950/40 text-emerald-200'
                  : 'border border-slate-800 bg-slate-950 text-slate-200'
            }`}
          >
            {m.role === 'assistant'
              ? m.content.split(/\*\*([^*\n]+)\*\*/g).map((part, index) =>
                  index % 2 ? <strong key={index} className="text-white">{part}</strong> : part)
              : m.content}
          </div>

          {m.receipt && (
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
              <span className="rounded-full border border-emerald-500/40 bg-emerald-950/40 px-2 py-0.5 text-emerald-200">
                {m.receipt.all_items_diet_ok ? '✓ Diet OK' : '✗ Diet issue'}
              </span>
              <span className="rounded-full border border-emerald-500/40 bg-emerald-950/40 px-2 py-0.5 text-emerald-200">
                {m.receipt.all_items_allergen_ok ? '✓ Allergens OK' : '✗ Allergen issue'}
              </span>
              {!m.receipt.within_profile_budget && (
                <span className="rounded-full border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 text-amber-200">
                  ⚠ Over ₹{m.receipt.profile_budget_inr} budget
                </span>
              )}
              {m.receipt.requires_high_value_ack && (
                <span className="rounded-full border border-red-500/40 bg-red-950/40 px-2 py-0.5 text-red-200">
                  ! Over ₹2,000 — re-confirm required
                </span>
              )}
            </div>
          )}

          {m.evidence && <WhyThisPanel evidence={m.evidence} />}
          {m.assistantSaw && m.assistantSaw.length > 0 && (
            <AssistantSawPanel steps={m.assistantSaw} withheld={m.withheldFlags ?? []} onShowRestaurantText={onShowRestaurantText} />
          )}

          {m.traces && m.traces.length > 0 && (
            <div className="mt-1.5 w-full max-w-[85%] rounded-lg border border-slate-800 bg-slate-950/70 text-xs">
              <button
                type="button"
                aria-expanded={Boolean(expandedTrace[m.id])}
                onClick={() => onToggleTrace(m.id)}
                className="flex w-full items-center justify-between px-3 py-1.5 text-slate-400 hover:text-slate-200"
              >
                <span>
                  Tool trace ({m.traces.length} call{m.traces.length === 1 ? '' : 's'})
                </span>
                <span>{expandedTrace[m.id] ? 'Hide' : 'Show'}</span>
              </button>
              {expandedTrace[m.id] && (
                <ul className="divide-y divide-slate-800 border-t border-slate-800">
                  {m.traces.map((t) => (
                    <li key={t.step} className="px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-semibold ${
                            t.isError ? 'text-red-300' : 'text-emerald-300'
                          }`}
                        >
                          {t.step}. {TOOL_LABELS[t.tool] ?? t.tool}
                        </span>
                        <span className="text-slate-500">{t.durationMs}ms</span>
                      </div>
                      <div className="mt-0.5 text-slate-300">{t.summary}</div>
                      <pre className="mt-1 overflow-x-auto rounded bg-slate-900 p-1.5 text-[10px] text-slate-400">
                        {JSON.stringify(t.args)}
                      </pre>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {m.meta && <span className="mt-1 text-[11px] text-slate-500">{m.meta}</span>}
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );
}
