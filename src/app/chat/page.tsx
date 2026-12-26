'use client';

/**
 * What: Genie ordering chat page wiring SSE agent streaming, live order SSE, and sidebars.
 * Why: Main interactive web UI driving the exact same /mcp endpoint as external clients.
 * Called by: Next.js App Router at /chat.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavBar } from '@/components/NavBar';
import { ChatSidebars } from '@/components/chat/ChatSidebars';
import { MessageFeed } from '@/components/chat/MessageFeed';
import type {
  CartView,
  ChatMsg,
  OrderSummaryView,
  SafetyReceipt,
  PreviewEvidence,
  AssistantSawStep,
  TraceEntry,
  UntrustedDescriptionView,
  UsualSuggestionView,
} from '@/components/chat/types';
import { PlanCard, type ApplyResult, type PlanFormValue, type ProposeResponse } from '@/components/chat/PlanCard';
import { useCartSync } from '@/components/chat/useCartSync';
import { useVoice } from '@/components/chat/useVoice';

export default function ChatPage() {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Hi! I am Twiggy Genie. Tell me what you want to eat, ask for spice/budget filters, update quantities ("make it two"), or say "preview order". I will always ask before placing an order.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [agentState, setAgentState] = useState<Record<string, unknown>>({});
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderSummaryView[]>([]);
  const [usual, setUsual] = useState<UsualSuggestionView | null>(null);
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const [untrustedDesc, setUntrustedDesc] = useState<UntrustedDescriptionView | null>(null);
  const [profileLabel, setProfileLabel] = useState('');
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [syncNotice, setSyncNotice] = useState('');
  const [offline, setOffline] = useState(false);
  const watchedOrderRef = useRef<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [planInitial, setPlanInitial] = useState<PlanFormValue>({ portions: null, cap_inr: null, extra_diners: [] });
  const [planProposal, setPlanProposal] = useState<ProposeResponse | null>(null);
  const [planKey, setPlanKey] = useState(0);
  const [attachedPlan, setAttachedPlan] = useState<{ label: string; source: string; group_id?: string | null } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<EventSource | null>(null);
  const voice = useVoice((transcript) =>
    setInput((prev) => (prev ? `${prev} ${transcript}` : transcript)),
  );

  async function refreshSidebars() {
    const [pRes, cRes, oRes, uRes] = await Promise.all([
      fetch('/api/profile'),
      fetch('/api/cart'),
      fetch('/api/orders'),
      fetch('/api/preferences/usual'),
    ]);
    if (pRes.status === 401) {
      router.push('/login');
      return;
    }
    if (pRes.ok) {
      const pj = (await pRes.json()) as {
        profile: { diet: string; city: string; default_budget: number; allergens: string[] };
      };
      const p = pj.profile;
      setProfileLabel(
        `${p.diet.toUpperCase()} · ${p.city} · ₹${p.default_budget}${
          p.allergens.length ? ` · No ${p.allergens.join('/')}` : ''
        }`,
      );
    }
    if (cRes.ok) {
      const body = (await cRes.json()) as CartView & { cart_version?: string };
      setCart(body);
      // Our own refresh (mount or after a Genie turn) is not an "elsewhere" change.
      if (body.cart_version) cartSync.current?.acknowledge(body.cart_version);
    }
    void fetch('/api/plan/attached').then(async (r) => {
      if (r.ok) setAttachedPlan(((await r.json()) as { attached_plan: { label: string; source: string; group_id: string | null } | null }).attached_plan);
    }).catch(() => undefined);
    if (oRes.ok) {
      const oj = (await oRes.json()) as { orders: OrderSummaryView[] };
      setOrders(oj.orders ?? []);
    }
    if (uRes.ok) {
      const uj = (await uRes.json()) as { usual: UsualSuggestionView | null };
      setUsual(uj.usual ?? null);
    }
  }

  // Cross-client continuity: the same server cart may be edited from Claude, Cursor or another tab.
  const cartSync = useCartSync({
    enabled: flags.cartSync === true,
    paused: sending,
    onOnlineChange: (online) => setOffline(!online),
    onUnauthorized: () => router.push('/login'),
    onChange: (snapshot, origin) => {
      const next = snapshot.body as CartView;
      const hadItems = (cart?.items.length ?? 0) > 0;
      setCart(next);
      if (origin !== 'external') return;
      // A preview or approval shown here no longer matches the cart: retire it. Never carry a
      // "yes" across clients; Genie needs a fresh visible preview before it accepts one.
      setAgentState((prev) => ({
        ...prev,
        previewConfirmationId: null,
        previewShownInPriorTurn: false,
        previewRequiresHighValueAck: false,
        highValueAskedInPriorTurn: false,
        previewTotalInr: null,
        pendingAlternative: undefined,
      }));
      setSyncNotice('Cart updated elsewhere. Any earlier preview here was cleared.');
      if (hadItems && next.items.length === 0) void refreshOrdersAfterExternalCheckout();
    },
  });

  function retirePreview() {
    setAgentState((prev) => ({
      ...prev, previewConfirmationId: null, previewShownInPriorTurn: false, previewRequiresHighValueAck: false,
      highValueAskedInPriorTurn: false, previewTotalInr: null, pendingAlternative: undefined,
    }));
  }

  function addStatus(content: string) {
    setMessages((prev) => [...prev, { id: `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, role: 'status', content }]);
  }

  function onPlanApplied(result: ApplyResult) {
    setCart(result.cart);
    cartSync.current?.acknowledge(result.cart_version);
    setAttachedPlan({ label: result.attached_plan.label, source: 'plan' });
    setPlanProposal(null);
    retirePreview(); // any earlier preview is for a different cart
  }

  async function leaveAttachedPlan() {
    const res = await fetch('/api/plan/attached', { method: 'DELETE' });
    const body = (await res.json().catch(() => ({}))) as { message?: string; next_step?: string };
    if (!res.ok) { addStatus(`Could not leave the plan: ${[body.message, body.next_step].filter(Boolean).join(' ')}`); return; }
    setAttachedPlan(null);
    retirePreview();
    addStatus('Web action: left the meal plan. Your cart is unchanged; its plan restrictions are removed, so any earlier preview must be redone.');
  }

  async function refreshOrdersAfterExternalCheckout() {
    const res = await fetch('/api/orders');
    if (!res.ok) return;
    const { orders: list } = (await res.json()) as { orders: OrderSummaryView[] };
    setOrders(list ?? []);
    const active = (list ?? []).find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
    if (active && watchedOrderRef.current !== active.order_id) subscribeOrderStream(active.order_id);
  }

  useEffect(() => {
    void fetch('/api/flags').then(async (r) => (r.ok ? setFlags(await r.json()) : undefined)).catch(() => undefined);
    void refreshSidebars();
    return () => streamRef.current?.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function subscribeOrderStream(orderId: string) {
    if (watchedOrderRef.current === orderId && streamRef.current?.readyState !== EventSource.CLOSED) return;
    watchedOrderRef.current = orderId;
    streamRef.current?.close();
    const es = new EventSource(`/api/orders/${orderId}/stream`);
    streamRef.current = es;
    let lastStatus: string | undefined;
    es.addEventListener('status', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as OrderSummaryView;
        if (lastStatus === data.status) return;
        lastStatus = data.status;
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-${orderId}-${data.status}-${Date.now()}`,
            role: 'status',
            content: `Live update · Order ${data.order_id} (${data.restaurant_name}): ${data.status}${
              data.status === 'DELIVERED' || data.status === 'CANCELLED'
                ? ''
                : ` · ~${data.minutes_remaining} min remaining`
            }`,
          },
        ]);
        void refreshSidebars();
        if (data.status === 'DELIVERED' || data.status === 'CANCELLED') es.close();
      } catch {
        // ignore malformed chunk
      }
    });
    // EventSource reconnects after bounded server streams and transient disconnects.
  }

  async function loadUntrustedDescription(restaurantId: string) {
    const res = await fetch(`/api/restaurants/${restaurantId}/menu?include_descriptions=1`);
    if (!res.ok) return;
    const data = (await res.json()) as {
      restaurant: { name: string; restaurant_provided_description?: string; content_flags: string[] };
    };
    setUntrustedDesc({
      restaurant: data.restaurant.name,
      text: data.restaurant.restaurant_provided_description ?? '(empty)',
      flags: data.restaurant.content_flags ?? [],
    });
  }

  async function cancelOrderById(orderId: string) {
    const res = await fetch(`/api/orders/${orderId}/cancel`, { method: 'POST' });
    const data = (await res.json()) as { status?: string; message?: string };
    setMessages((prev) => [
      ...prev,
      {
        id: `cancel-${Date.now()}`,
        role: 'status',
        content: res.ok
          ? `Order ${orderId} status: ${data.status ?? 'CANCELLED'}.`
          : `Could not cancel ${orderId}: ${data.message ?? 'Error'}`,
      },
    ]);
    await refreshSidebars();
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setSyncNotice('');
    setAgentState({}); // Hide the previous approval action, including on a failed request.
    setInput('');

    const assistantId = `a-${Date.now() + 1}`;
    const history = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-10)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', content: trimmed },
      { id: assistantId, role: 'assistant', content: 'Thinking...', traces: [] },
    ]);

    try {
      const nextState = usual ? { ...agentState, usualSuggestion: usual } : agentState;
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed, history, state: nextState }),
      });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(j.message ?? `Chat API returned HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const collectedTraces: TraceEntry[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() ?? '';

        for (const chunk of chunks) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          const payload = JSON.parse(line.slice(5).trim()) as {
            type: string;
            entry?: TraceEntry;
            text?: string;
            cart?: CartView;
            preview?: { safety_receipt?: SafetyReceipt; restaurant_id?: string };
            evidence?: PreviewEvidence | null;
            assistant_saw?: AssistantSawStep[] | null;
            withheld_description_flags?: Array<{ id: string; flags: string[] }>;
            proposal?: ProposeResponse;
            prefill?: PlanFormValue;
            order?: OrderSummaryView;
            reply?: string;
            provider?: string;
            latencyMs?: number;
            toolCalls?: number;
            state?: Record<string, unknown>;
            message?: string;
          };

          if (payload.type === 'tool_result' && payload.entry) {
            collectedTraces.push(payload.entry);
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, traces: [...collectedTraces] } : m)));
          } else if (payload.type === 'cart_update' && payload.cart) {
            setCart(payload.cart);
          } else if (payload.type === 'preview_shown' && payload.preview?.safety_receipt) {
            const receipt = payload.preview.safety_receipt;
            const evidence = payload.evidence ?? null;
            const assistantSaw = payload.assistant_saw ?? null;
            const withheldFlags = payload.withheld_description_flags ?? [];
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, receipt, evidence, assistantSaw, withheldFlags } : m)));
          } else if (payload.type === 'plan_proposed' && payload.proposal) {
            setPlanInitial({ ...payload.proposal.request });
            setPlanProposal(payload.proposal);
            setPlanKey((k) => k + 1);
            setPlanOpen(true);
            retirePreview(); // planning is an intervening request: no earlier Confirm button stays live
          } else if (payload.type === 'plan_form' && payload.prefill) {
            setPlanInitial(payload.prefill);
            setPlanProposal(null);
            setPlanKey((k) => k + 1);
            setPlanOpen(true);
            retirePreview(); // planning is an intervening request: no earlier Confirm button stays live
          } else if (payload.type === 'order_placed' && payload.order?.order_id) {
            subscribeOrderStream(payload.order.order_id);
          } else if (payload.type === 'text_delta' && payload.text) {
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: payload.text! } : m)));
          } else if (payload.type === 'done') {
            if (payload.state) setAgentState(payload.state);
            if (payload.reply) voice.speakText(payload.reply);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: payload.reply ?? m.content,
                      traces: [...collectedTraces],
                      meta: `${payload.provider ?? 'mock'} · ${payload.toolCalls ?? 0} tool(s) · ${payload.latencyMs ?? 0}ms`,
                    }
                  : m,
              ),
            );
            await refreshSidebars();
          } else if (payload.type === 'error') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: `Error: ${payload.message ?? 'Agent failed'}` } : m,
              ),
            );
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: `Error: ${err instanceof Error ? err.message : String(err)}` }
            : m,
        ),
      );
    } finally {
      setSending(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <NavBar />
      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-3">
        <section className="flex min-h-[75vh] min-w-0 flex-col rounded-xl border border-slate-800 bg-slate-900/50 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div>
              <h1 className="text-sm font-semibold text-white">Genie Ordering Chat</h1>
              <p className="text-xs text-amber-300">{profileLabel || 'Loading profile...'}</p>
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {flags.planner && (
                <button type="button" onClick={() => { retirePreview(); setPlanProposal(null); setPlanKey((k) => k + 1); setPlanOpen(true); }} className="rounded-full border border-sky-500/50 bg-sky-950/40 px-2.5 py-1 text-sky-200 hover:border-sky-300">
                  Plan a meal
                </button>
              )}
              {usual && usual.is_open && (
                <button type="button" onClick={() => void sendMessage('Order my usual')} className="rounded-full border border-emerald-500/50 bg-emerald-950/50 px-2.5 py-1 text-emerald-200 hover:border-emerald-400">
                  Your usual from {usual.restaurant_name}?
                </button>
              )}
              <button type="button" onClick={() => void sendMessage('Find spicy veg dinner under ₹400')} className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 hover:border-amber-400">
                Spicy veg under ₹400
              </button>
              <button type="button" onClick={() => void sendMessage('Find a mild vegetarian meal under ₹350')} className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 hover:border-amber-400">
                Mild veg under ₹350
              </button>
              <button type="button" onClick={() => void sendMessage('make it two')} className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 hover:border-amber-400">
                Make it two
              </button>
            </div>
          </div>

          {(syncNotice || offline) && (
            <div role="status" aria-live="polite" className="border-b border-sky-500/30 bg-sky-950/40 px-4 py-1.5 text-xs text-sky-200">
              {offline ? 'Offline. Showing the last confirmed cart; it will refresh when you reconnect.' : syncNotice}
            </div>
          )}

          {attachedPlan && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-950/20 px-4 py-1.5 text-xs text-amber-100">
              <span>
                {attachedPlan.source === 'group'
                  ? 'Your cart holds an imported group order. It is locked until you reopen or abandon the group; preview and confirm it here as usual.'
                  : `Cart follows a ${attachedPlan.label}: every dish must suit every diner${attachedPlan.label.includes('cap') ? ' and fit the cap' : ''}.`}
              </span>
              {attachedPlan.source === 'group' && attachedPlan.group_id && (
                <a href={`/groups/${attachedPlan.group_id}`} className="rounded border border-amber-400/60 px-2 py-0.5 hover:bg-amber-900/40">Open group</a>
              )}
              {attachedPlan.source === 'plan' && (
                <button type="button" onClick={() => void leaveAttachedPlan()} className="rounded border border-amber-400/60 px-2 py-0.5 hover:bg-amber-900/40">Leave plan</button>
              )}
            </div>
          )}

          <MessageFeed
            messages={messages}
            expandedTrace={expandedTrace}
            onToggleTrace={(id) => setExpandedTrace((prev) => ({ ...prev, [id]: !prev[id] }))}
            onShowRestaurantText={(id) => void loadUntrustedDescription(id)}
            endRef={endRef}
          />

          {!sending && agentState.previewShownInPriorTurn === true && typeof agentState.previewTotalInr === 'number' && (
            <div className="flex flex-wrap items-center gap-3 border-t border-slate-800 px-4 py-3 text-sm">
              <button
                type="button"
                onClick={() => void sendMessage(agentState.highValueAskedInPriorTurn
                  ? `yes, confirm ₹${agentState.previewTotalInr}` : 'yes')}
                className="rounded-lg bg-amber-400 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-300"
              >
                {agentState.previewRequiresHighValueAck && !agentState.highValueAskedInPriorTurn
                  ? 'Review high-value order' : 'Confirm order'} · ₹{agentState.previewTotalInr}
              </button>
              <button type="button" onClick={() => void sendMessage('No')} className="text-slate-300 hover:text-white">
                Keep in cart
              </button>
            </div>
          )}

          {planOpen && flags.planner && (
            <PlanCard
              key={planKey}
              initial={planInitial}
              proposal={planProposal}
              currentCart={cart}
              onClose={() => setPlanOpen(false)}
              onApplied={onPlanApplied}
              onNotice={addStatus}
              groupsEnabled={flags.groups === true}
            />
          )}

          {voice.voiceNotice && (
            <div className="border-t border-amber-500/30 bg-amber-950/30 px-3 py-1.5 text-[11px] text-amber-200">
              {voice.voiceNotice}
            </div>
          )}
          <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-slate-800 p-3">
            <button
              type="button"
              onClick={voice.toggleVoiceInput}
              title={voice.voiceInSupported ? 'Speak your order' : 'Voice not supported in this browser'}
              className={`rounded-lg border px-2.5 py-2 text-xs font-medium ${
                voice.listening
                  ? 'border-red-400 bg-red-950/60 text-red-200'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-amber-400'
              }`}
            >
              {voice.listening ? 'Stop' : 'Mic'}
            </button>
            <button
              type="button"
              onClick={voice.toggleSpeakReplies}
              title={voice.voiceOutSupported ? 'Toggle spoken replies' : 'Voice not supported in this browser'}
              className={`rounded-lg border px-2.5 py-2 text-xs font-medium ${
                voice.speakReplies
                  ? 'border-emerald-400 bg-emerald-950/60 text-emerald-200'
                  : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-amber-400'
              }`}
            >
              {voice.speakReplies ? 'TTS On' : 'TTS'}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              aria-label="Message Genie"
              placeholder='Ask Genie... ("kuch spicy veg under 300 chahiye", "make it two", "haan")'
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-amber-400"
            />
            <button type="submit" disabled={sending} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60">
              {sending ? '...' : 'Send'}
            </button>
          </form>
        </section>

        <ChatSidebars
          cart={cart}
          untrustedDesc={untrustedDesc}
          orders={orders}
          onLoadUntrustedDescription={(id) => void loadUntrustedDescription(id)}
          onWatchOrder={subscribeOrderStream}
          onCancelOrder={(id) => void cancelOrderById(id)}
        />
      </main>
    </div>
  );
}
