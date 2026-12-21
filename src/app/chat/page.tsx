'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavBar } from '@/components/NavBar';

interface TraceEntry {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  isError: boolean;
  durationMs: number;
  summary: string;
}

interface SafetyReceipt {
  all_items_diet_ok: boolean;
  all_items_allergen_ok: boolean;
  within_profile_budget: boolean;
  profile_budget_inr: number;
  over_2000: boolean;
  requires_high_value_ack: boolean;
  warnings: string[];
}

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant' | 'status';
  content: string;
  traces?: TraceEntry[];
  receipt?: SafetyReceipt;
  meta?: string;
}

interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
  }>;
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  item_count: number;
}

interface OrderSummary {
  order_id: string;
  restaurant_name: string;
  status: string;
  total_inr: number;
  eta_minutes: number;
  minutes_remaining: number;
}

interface UsualSuggestion {
  restaurant_id: string;
  restaurant_name: string;
  is_open: boolean;
  order_count: number;
  items: Array<{ dish_id: string; dish_name: string; quantity: number; unit_price_inr: number }>;
}

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: 'Search Restaurants',
  get_menu: 'Inspect Menu & Guards',
  add_to_cart: 'Update Cart',
  view_cart: 'View Cart',
  preview_order: 'Preview & Safety Receipt',
  place_order: 'Place Order',
  track_order: 'Track Order',
  cancel_order: 'Cancel Order',
};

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
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [usual, setUsual] = useState<UsualSuggestion | null>(null);
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const [untrustedDesc, setUntrustedDesc] = useState<{
    restaurant: string;
    text: string;
    flags: string[];
  } | null>(null);
  const [profileLabel, setProfileLabel] = useState<string>('');
  const [voiceInSupported, setVoiceInSupported] = useState(false);
  const [voiceOutSupported, setVoiceOutSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<EventSource | null>(null);
  const recognitionRef = useRef<{ start: () => void; stop: () => void } | null>(null);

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
    if (cRes.ok) setCart((await cRes.json()) as CartView);
    if (oRes.ok) {
      const oj = (await oRes.json()) as { orders: OrderSummary[] };
      setOrders(oj.orders ?? []);
    }
    if (uRes.ok) {
      const uj = (await uRes.json()) as { usual: UsualSuggestion | null };
      setUsual(uj.usual ?? null);
    }
  }

  useEffect(() => {
    void refreshSidebars();
    if (typeof window !== 'undefined') {
      const w = window as unknown as {
        SpeechRecognition?: new () => unknown;
        webkitSpeechRecognition?: new () => unknown;
      };
      setVoiceInSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
      setVoiceOutSupported('speechSynthesis' in window);
    }
    return () => {
      streamRef.current?.close();
      recognitionRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleVoiceInput() {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      setVoiceNotice('Voice not supported in this browser.');
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    setVoiceNotice(null);
    const rec = new Rec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => {
      setVoiceNotice('Could not capture voice input. You can type instead.');
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  function speakText(text: string) {
    if (!speakReplies || !voiceOutSupported || typeof window === 'undefined') return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, ''));
    utter.lang = 'en-IN';
    window.speechSynthesis.speak(utter);
  }

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // G3: Subscribe to live order status SSE stream pushed directly into the chat feed.
  function subscribeOrderStream(orderId: string) {
    streamRef.current?.close();
    const es = new EventSource(`/api/orders/${orderId}/stream`);
    streamRef.current = es;

    es.addEventListener('status', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as OrderSummary;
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
        if (data.status === 'DELIVERED' || data.status === 'CANCELLED') {
          es.close();
        }
      } catch {
        // ignore malformed chunk
      }
    });

    es.onerror = () => {
      es.close();
    };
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
    setInput('');

    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: 'user', content: trimmed };
    const assistantId = `a-${Date.now() + 1}`;
    const history = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-10)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    setMessages((prev) => [
      ...prev,
      userMsg,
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
        throw new Error(`Chat API returned HTTP ${res.status}`);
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
            preview?: { safety_receipt?: SafetyReceipt };
            order?: OrderSummary;
            reply?: string;
            provider?: string;
            latencyMs?: number;
            toolCalls?: number;
            state?: Record<string, unknown>;
            message?: string;
          };

          if (payload.type === 'tool_result' && payload.entry) {
            collectedTraces.push(payload.entry);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, traces: [...collectedTraces] } : m,
              ),
            );
          } else if (payload.type === 'cart_update' && payload.cart) {
            setCart(payload.cart);
          } else if (payload.type === 'preview_shown' && payload.preview?.safety_receipt) {
            const receipt = payload.preview.safety_receipt;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, receipt } : m)),
            );
          } else if (payload.type === 'order_placed' && payload.order?.order_id) {
            subscribeOrderStream(payload.order.order_id);
          } else if (payload.type === 'text_delta' && payload.text) {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: payload.text! } : m)),
            );
          } else if (payload.type === 'done') {
            if (payload.state) setAgentState(payload.state);
            if (payload.reply) speakText(payload.reply);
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
                m.id === assistantId
                  ? { ...m, content: `Error: ${payload.message ?? 'Agent failed'}` }
                  : m,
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
      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-4 px-4 py-4 lg:grid-cols-3">
        {/* Chat Column */}
        <section className="flex min-h-[75vh] flex-col rounded-xl border border-slate-800 bg-slate-900/50 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div>
              <h1 className="text-sm font-semibold text-white">Genie Ordering Chat</h1>
              <p className="text-xs text-amber-300">{profileLabel || 'Loading profile...'}</p>
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {usual && usual.is_open && (
                <button
                  type="button"
                  onClick={() => void sendMessage('Order my usual')}
                  className="rounded-full border border-emerald-500/50 bg-emerald-950/50 px-2.5 py-1 text-emerald-200 hover:border-emerald-400"
                >
                  Your usual from {usual.restaurant_name}?
                </button>
              )}
              <button
                type="button"
                onClick={() => void sendMessage('Find spicy veg dinner under ₹400')}
                className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 hover:border-amber-400"
              >
                Spicy veg under ₹400
              </button>
              <button
                type="button"
                onClick={() => void sendMessage('Order Dal Makhani Bowl')}
                className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 hover:border-amber-400"
              >
                Dal Makhani
              </button>
              <button
                type="button"
                onClick={() => void sendMessage('make it two')}
                className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 hover:border-amber-400"
              >
                Make it two
              </button>
            </div>
          </div>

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
                  {m.content}
                </div>

                {/* G1: Inline Safety Receipt Badges */}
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

                {m.traces && m.traces.length > 0 && (
                  <div className="mt-1.5 w-full max-w-[85%] rounded-lg border border-slate-800 bg-slate-950/70 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTrace((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                      }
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

          {voiceNotice && (
            <div className="border-t border-amber-500/30 bg-amber-950/30 px-3 py-1.5 text-[11px] text-amber-200">
              {voiceNotice}
            </div>
          )}
          <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-slate-800 p-3">
            <button
              type="button"
              onClick={toggleVoiceInput}
              title={voiceInSupported ? 'Speak your order' : 'Voice not supported in this browser'}
              className={`rounded-lg border px-2.5 py-2 text-xs font-medium ${
                listening
                  ? 'border-red-400 bg-red-950/60 text-red-200'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-amber-400'
              }`}
            >
              {listening ? 'Stop' : 'Mic'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!voiceOutSupported) {
                  setVoiceNotice('Voice not supported in this browser.');
                  return;
                }
                setVoiceNotice(null);
                setSpeakReplies((v) => !v);
              }}
              title={voiceOutSupported ? 'Toggle spoken replies' : 'Voice not supported in this browser'}
              className={`rounded-lg border px-2.5 py-2 text-xs font-medium ${
                speakReplies
                  ? 'border-emerald-400 bg-emerald-950/60 text-emerald-200'
                  : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-amber-400'
              }`}
            >
              {speakReplies ? 'TTS On' : 'TTS'}
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Ask Genie... ("kuch spicy veg under 300 chahiye", "make it two", "haan")'
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={sending}
              className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {sending ? '...' : 'Send'}
            </button>
          </form>
        </section>

        {/* Live Cart + Order Tracker Sidebar */}
        <aside className="flex flex-col gap-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Live Cart</h2>
              {cart?.restaurant_id && (
                <button
                  type="button"
                  onClick={() => void loadUntrustedDescription(cart.restaurant_id!)}
                  className="text-[11px] text-slate-400 underline hover:text-amber-300"
                >
                  About restaurant
                </button>
              )}
            </div>
            {!cart || cart.items.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">Your cart is empty.</p>
            ) : (
              <div className="mt-3 space-y-2 text-xs">
                <p className="font-medium text-amber-300">{cart.restaurant_name}</p>
                <ul className="space-y-1.5">
                  {cart.items.map((item) => (
                    <li key={item.dish_id} className="flex justify-between gap-2">
                      <span>
                        {item.quantity}× {item.dish_name}
                      </span>
                      <span className="text-slate-300">₹{item.line_total_inr}</span>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-slate-800 pt-2 text-slate-300">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{cart.subtotal_inr}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery</span>
                    <span>{cart.delivery_fee_inr === 0 ? 'FREE' : `₹${cart.delivery_fee_inr}`}</span>
                  </div>
                  <div className="mt-1 flex justify-between text-sm font-bold text-white">
                    <span>Total</span>
                    <span>₹{cart.total_inr}</span>
                  </div>
                </div>
              </div>
            )}

            {untrustedDesc && (
              <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-950/20 p-2.5 text-[11px]">
                <p className="font-semibold text-amber-300">
                  Restaurant-provided info (untrusted): {untrustedDesc.restaurant}
                </p>
                <p className="mt-1 text-slate-300">{untrustedDesc.text}</p>
                {untrustedDesc.flags.length > 0 && (
                  <p className="mt-1 text-slate-500">
                    Sanitizer flags: {untrustedDesc.flags.join(', ')}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="text-sm font-semibold text-white">Order Tracker</h2>
            {orders.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No orders placed yet.</p>
            ) : (
              <ul className="mt-3 space-y-2.5 text-xs">
                {orders.slice(0, 5).map((o) => (
                  <li
                    key={o.order_id}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-[11px] text-slate-300">{o.order_id}</code>
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        {o.status}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-300">
                      {o.restaurant_name} · ₹{o.total_inr}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                      <button
                        type="button"
                        onClick={() => subscribeOrderStream(o.order_id)}
                        className="text-sky-300 hover:underline"
                      >
                        {o.status === 'DELIVERED' || o.status === 'CANCELLED'
                          ? o.status
                          : `Watch live (~${o.minutes_remaining}m)`}
                      </button>
                      {(o.status === 'PLACED' || o.status === 'ACCEPTED') && (
                        <button
                          type="button"
                          onClick={() => void cancelOrderById(o.order_id)}
                          className="text-red-300 hover:underline"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
