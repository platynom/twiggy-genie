'use client';

/**
 * What: Renders the conversation: welcome state, user and Genie messages, live order updates,
 *       safety receipt checks, "Why this?" / "What the assistant saw", and the real MCP tool
 *       activity for each turn. A slot lets the page place the meal planner under the message
 *       that produced it.
 * Why: Presentation only; streaming state stays in ChatPage. Tool activity is drawn from the
 *      server's tool_result events, so only steps that actually ran are shown.
 * Called by: src/app/chat/page.tsx.
 */

import type { ReactNode, RefObject } from 'react';
import { GenieAvatar, WorkingDots } from '../brand/Brand';
import { Icon, type IconName } from '../ui/Icon';
import { AssistantSawPanel, WhyThisPanel } from './PreviewPanels';
import { Cooking, DishTiles, ReplyDishes } from './DishPhoto';
import { DIET_NAME } from './diet-switch';
import { TOOL_LABELS, type ChatMsg, type TraceEntry } from './types';

const DONE_LABELS: Record<string, [string, IconName]> = {
  search_restaurants: ['Searched restaurants', 'search'],
  get_menu: ['Checked the menu against your profile', 'leaf'],
  add_to_cart: ['Updated your cart', 'cart'],
  view_cart: ['Read your cart', 'cart'],
  preview_order: ['Prepared the order preview', 'receipt'],
  place_order: ['Placed the order', 'check'],
  track_order: ['Checked order status', 'bike'],
  cancel_order: ['Cancelled the order', 'x'],
};

interface MessageFeedProps {
  messages: ChatMsg[];
  expandedTrace: Record<string, boolean>;
  onToggleTrace: (msgId: string) => void;
  onShowRestaurantText: (restaurantId: string) => void;
  endRef: RefObject<HTMLDivElement | null>;
  welcome: ReactNode;
  renderAfter?: (msgId: string) => ReactNode;
  onRetry?: () => void;
  onDish: (dishId: string, dish: string, restaurant: string) => void;
  /** Answers a diet offer. Only the newest message's offer can be answered. */
  onDiet: (offer: NonNullable<ChatMsg['dietOffer']>, yes: boolean) => void;
  dietName: string;
}

function Rich({ text }: { text: string }) {
  return <>{text.split(/\*\*([^*\n]+)\*\*/g).map((part, i) => (i % 2 ? <strong key={i} className="font-semibold text-fg">{part}</strong> : part))}</>;
}

function Activity({ m, open, onToggle }: { m: ChatMsg; open: boolean; onToggle: () => void }) {
  const traces = m.traces ?? [];
  return (
    <div className="mt-2 w-full overflow-hidden rounded-xl border border-white/[0.06] bg-ink-950/60 text-xs">
      <button type="button" aria-expanded={open} onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-muted hover:text-fg">
        <span className="flex items-center gap-1.5">
          <Icon name="sparkle" size={14} className="text-brand-300" />
          Tool trace ({traces.length} call{traces.length === 1 ? '' : 's'})
          <span className="hidden text-subtle sm:inline">· what Genie did</span>
        </span>
        <Icon name="chevron-down" size={15} className={`transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {!open && (
        <ol className="flex flex-wrap gap-1.5 border-t border-white/[0.05] px-3 py-2">
          {traces.map((t) => <Step key={t.step} t={t} compact />)}
        </ol>
      )}
      {open && (
        <ol className="divide-y divide-white/[0.05] border-t border-white/[0.05]">
          {traces.map((t) => (
            <li key={t.step} className="px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <Step t={t} />
                <span className="text-subtle">{t.durationMs}ms</span>
              </div>
              <p className="mt-1 pl-6 text-muted">{t.summary}</p>
              <details className="mt-1 pl-6">
                <summary className="cursor-pointer text-[11px] text-subtle hover:text-muted">{t.tool} arguments</summary>
                <pre className="mt-1 overflow-x-auto rounded-lg bg-ink-900 p-2 text-[10px] text-muted scroll-thin">{JSON.stringify(t.args, null, 1)}</pre>
              </details>
            </li>
          ))}
          {m.meta && <li className="px-3 py-2 text-[11px] text-subtle">{m.meta}</li>}
        </ol>
      )}
    </div>
  );
}

function Step({ t, compact = false }: { t: TraceEntry; compact?: boolean }) {
  const [label, icon] = DONE_LABELS[t.tool] ?? [TOOL_LABELS[t.tool] ?? t.tool, 'sparkle'];
  if (compact) {
    return (
      <li className={`flex items-center gap-1 rounded-full px-2 py-0.5 ${t.isError ? 'bg-bad/10 text-bad' : 'bg-white/[0.04] text-muted'}`}>
        <Icon name={t.isError ? 'alert' : icon} size={12} />{t.isError ? `${label} (refused)` : label}
      </li>
    );
  }
  return (
    <span className={`flex items-center gap-2 font-semibold ${t.isError ? 'text-bad' : 'text-fg'}`}>
      <span className={`flex h-4 w-4 items-center justify-center rounded-full ${t.isError ? 'bg-bad/15' : 'bg-ok/15 text-ok'}`}>
        <Icon name={t.isError ? 'x' : 'check'} size={10} strokeWidth={3} />
      </span>
      {t.step}. {label}{t.isError ? ' (refused by the server)' : ''}
    </span>
  );
}

function StatusLine({ m }: { m: ChatMsg }) {
  const live = m.content.startsWith('Live update');
  const failed = /^Could not|^Error/.test(m.content);
  const icon: IconName = live ? 'bike' : failed ? 'alert' : m.content.startsWith('Web action') ? 'check' : 'info';
  return (
    <div className="flex justify-center">
      <p role="status" className={`flex max-w-[92%] items-start gap-2 rounded-xl px-3 py-2 text-xs leading-relaxed ${
        failed ? 'bg-bad/10 text-bad' : live ? 'bg-sky-500/10 text-sky-200' : 'bg-white/[0.04] text-muted'}`}>
        <Icon name={icon} size={14} className="mt-px" />
        <span>{m.content}</span>
      </p>
    </div>
  );
}

export function MessageFeed({ messages, expandedTrace, onToggleTrace, onShowRestaurantText, endRef, welcome, renderAfter, onRetry, onDish, onDiet, dietName }: MessageFeedProps) {
  const lastId = messages[messages.length - 1]?.id;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-3 py-4 sm:px-5" aria-live="polite" aria-relevant="additions">
      {messages.map((m) => {
        if (m.id === 'welcome') return <div key={m.id}>{welcome}{renderAfter?.(m.id)}</div>;
        if (m.role === 'status') return <div key={m.id} className="animate-fade">{<StatusLine m={m} />}{renderAfter?.(m.id)}</div>;
        if (m.role === 'user') {
          return (
            <div key={m.id} className="flex justify-end animate-rise">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-500 px-4 py-2.5 text-[15px] font-medium leading-relaxed text-(--on-brand) shadow-[0_8px_24px_-14px_rgba(255,180,32,0.9)]">{m.content}</div>
            </div>
          );
        }
        const thinking = m.content === 'Thinking...';
        const isError = m.content.startsWith('Error:');
        return (
          <div key={m.id} className="animate-rise">
          <div className="flex gap-2.5">
            <GenieAvatar size={30} />
            <div className="min-w-0 flex-1">
              {thinking ? (
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-md bg-ink-850 px-4 py-3 text-sm text-muted ring-1 ring-white/[0.05]">
                  <Cooking />
                  <span className="text-base font-bold text-brand-300">{m.traces?.length ? 'Finding food you can eat' : 'Thinking'}</span>
                  <WorkingDots />
                </div>
              ) : isError ? (
                <div role="alert" className="rounded-2xl rounded-tl-md border border-bad/30 bg-bad/10 px-4 py-3 text-sm text-bad">
                  <p className="flex items-center gap-2 font-semibold"><Icon name="alert" size={16} />Something went wrong</p>
                  <p className="mt-1 text-[13px] text-bad/90">{m.content.replace(/^Error:\s*/, '')}</p>
                  {onRetry && m.id === lastId && (
                    <button type="button" onClick={onRetry} className="btn btn-secondary mt-3 h-9 px-3 text-xs">Try again</button>
                  )}
                </div>
              ) : (
                <div className="w-fit max-w-full whitespace-pre-wrap rounded-2xl rounded-tl-md bg-ink-850 px-4 py-3 text-[15px] leading-relaxed text-slate-200 ring-1 ring-white/[0.05]">
                  <Rich text={m.content} />
                </div>
              )}

              {!thinking && !isError && <ReplyDishes text={m.content} />}
              {m.dishes && m.dishes.length > 0 && <DishTiles dishes={m.dishes} onDish={onDish} />}
              {m.dietOffer && !thinking && m.id === lastId && (
                <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label="Change your diet preference">
                  <button type="button" onClick={() => onDiet(m.dietOffer!, true)} className="btn btn-primary h-10 rounded-full px-4">Switch to {DIET_NAME[m.dietOffer.target]}</button>
                  {m.dietOffer.asked && <button type="button" onClick={() => onDiet(m.dietOffer!, false)} className="btn btn-secondary h-10 rounded-full px-4">Stay {dietName}</button>}
                </div>
              )}

              {m.receipt && (
                <ul className="mt-2 flex flex-wrap gap-1.5 text-[11px]" aria-label="Safety checks">
                  <li className={`chip ${m.receipt.all_items_diet_ok ? 'border-ok/30 text-ok' : 'border-bad/40 text-bad'}`}>
                    <Icon name={m.receipt.all_items_diet_ok ? 'check' : 'x'} size={12} />{m.receipt.all_items_diet_ok ? 'Diet OK' : 'Diet issue'}
                  </li>
                  <li className={`chip ${m.receipt.all_items_allergen_ok ? 'border-ok/30 text-ok' : 'border-bad/40 text-bad'}`}>
                    <Icon name={m.receipt.all_items_allergen_ok ? 'check' : 'x'} size={12} />{m.receipt.all_items_allergen_ok ? 'Allergens OK' : 'Allergen issue'}
                  </li>
                  {!m.receipt.within_profile_budget && (
                    <li className="chip border-warn/40 text-warn"><Icon name="wallet" size={12} />Over your ₹{m.receipt.profile_budget_inr} budget</li>
                  )}
                  {m.receipt.requires_high_value_ack && (
                    <li className="chip border-bad/40 text-bad"><Icon name="alert" size={12} />Over ₹2,000: second confirmation required</li>
                  )}
                </ul>
              )}

              {m.evidence && <WhyThisPanel evidence={m.evidence} />}
              {m.assistantSaw && m.assistantSaw.length > 0 && (
                <AssistantSawPanel steps={m.assistantSaw} withheld={m.withheldFlags ?? []} onShowRestaurantText={onShowRestaurantText} />
              )}
              {m.traces && m.traces.length > 0 && (
                <Activity m={m} open={Boolean(expandedTrace[m.id])} onToggle={() => onToggleTrace(m.id)} />
              )}
              {m.meta && !(m.traces && m.traces.length > 0) && <p className="mt-1.5 text-[11px] text-subtle">{m.meta}</p>}
            </div>
          </div>
          {renderAfter?.(m.id)}
          </div>
        );
      })}
      <div ref={endRef} />
    </div>
  );
}
