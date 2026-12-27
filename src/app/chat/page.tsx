'use client';

/**
 * What: Genie ordering chat page wiring SSE agent streaming, live order SSE, and sidebars.
 * Why: Main interactive web UI driving the exact same /mcp endpoint as external clients.
 * Called by: Next.js App Router at /chat.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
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
import { withSpeech } from '@/components/chat/voice-text';
import { Composer } from '@/components/chat/Composer';
import { Confetti, type MenuItem } from '@/components/chat/DishPhoto';
import { DIET_NAME, dietAnswer, dietForDish, dietWish, isSpecific, type Diet } from '@/components/chat/diet-switch';
import { photoFor } from '@/components/chat/dish-photos';
import { WelcomeState, type ProfileSummary } from '@/components/chat/WelcomeState';
import { CUISINE_PROMPTS, intentMessage, isCuisine, takePendingIntent, OPEN_PLANNER_EVENT } from '@/lib/pending-intent';
import { GenieAvatar } from '@/components/brand/Brand';
import { Icon } from '@/components/ui/Icon';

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
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [planAnchor, setPlanAnchor] = useState<string>('welcome');
  const [atBottom, setAtBottom] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastUserText = useRef('');
  const pendingSent = useRef(false);
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [syncNotice, setSyncNotice] = useState('');
  const [offline, setOffline] = useState(false);
  const watchedOrderRef = useRef<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [planInitial, setPlanInitial] = useState<PlanFormValue>({ portions: null, cap_inr: null, extra_diners: [] });
  const [planProposal, setPlanProposal] = useState<ProposeResponse | null>(null);
  const [planKey, setPlanKey] = useState(0);
  const [celebrate, setCelebrate] = useState(0);
  const planRef = useRef<HTMLDivElement | null>(null);
  const revealPlanner = useRef(false);
  const [attachedPlan, setAttachedPlan] = useState<{ label: string; source: string; group_id?: string | null } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<ChatMsg[]>([]);
  const streamRef = useRef<EventSource | null>(null);
  // Speech is written into the message box while the user talks, after anything already typed.
  const typedBeforeVoice = useRef('');
  const voice = useVoice((heard) => setInput(withSpeech(typedBeforeVoice.current, heard)));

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
        user?: { name: string };
        profile: { diet: string; city: string; default_budget: number; allergens: string[] };
      };
      const p = pj.profile;
      setProfile({ name: pj.user?.name ?? '', diet: p.diet, city: p.city, default_budget: p.default_budget, allergens: p.allergens });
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

  // Carts from a plan apply or a Genie tool result carry no budget summary. Keep the previous one
  // (the meter hides itself while its total does not match the cart) and re-read GET /api/cart,
  // so the meter never shows a stale or guessed limit.
  function showCartWithoutBudget(next: CartView) {
    setCart((prev) => ({ ...next, budget: next.budget ?? prev?.budget }));
    if (!next.budget) {
      void fetch('/api/cart').then(async (r) => {
        if (!r.ok) return;
        const body = (await r.json()) as CartView & { cart_version?: string };
        setCart(body);
        if (body.cart_version) cartSync.current?.acknowledge(body.cart_version);
      }).catch(() => undefined);
    }
  }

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
    showCartWithoutBudget(result.cart);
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
    void fetch('/api/flags').then(async (r) => {
      if (!r.ok) return;
      const f = (await r.json()) as Record<string, boolean>;
      setFlags(f);
      // Entry points, each used at most once (the ref guards React Strict Mode's double effect; the
      // URL is replaced and the stored intent removed, so refresh/back never repeat it):
      //  - ?plan=1 opens the planner when the flag is on;
      //  - ?cuisine=<one of the catalog's eight> sends that card's fixed discovery request;
      //  - a home-page intent kept across sign-in (src/lib/pending-intent.ts) does the same.
      // Arbitrary text in the URL is never sent. Restoring an intent only searches or opens the
      // planner; it never edits the cart, the profile or a limit, and never confirms an order.
      if (pendingSent.current) return;
      pendingSent.current = true;
      const params = new URLSearchParams(window.location.search);
      const urlCuisine = params.get('cuisine');
      const stored = takePendingIntent();
      if (window.location.search) window.history.replaceState(null, '', '/chat');
      const intent = params.get('plan') === '1' ? { kind: 'plan' as const }
        : isCuisine(urlCuisine) ? { kind: 'cuisine' as const, cuisine: urlCuisine } : stored;
      if (!intent) return;
      if (intent.kind === 'plan') {
        if (f.planner) openPlanner();
        else addStatus('The meal planner is switched off right now. You can still ask Genie for a meal.');
        return;
      }
      const message = intentMessage(intent);
      if (message) void sendMessage(intent.kind === 'cuisine' ? CUISINE_PROMPTS[intent.cuisine] : message);
    }).catch(() => undefined);
    void refreshSidebars();
    return () => streamRef.current?.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow new messages only while the reader is already at the bottom.
  useEffect(() => {
    if (atBottom) endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  // Photos and refreshed suggestions change the feed's height just after a reply. Keep the newest
  // message in view for a moment, and stop at once when the user scrolls or taps.
  const followUntil = useRef(0);
  function follow() { followUntil.current = Date.now() + 2500; }
  useEffect(() => {
    const feed = scrollRef.current;
    if (!feed?.firstElementChild) return;
    const grown = new ResizeObserver(() => {
      if (Date.now() < followUntil.current) { feed.scrollTop = feed.scrollHeight; setAtBottom(true); }
    });
    grown.observe(feed.firstElementChild);
    const stop = () => { followUntil.current = 0; };
    const acts = ['pointerdown', 'wheel', 'touchmove'] as const;
    acts.forEach((a) => feed.addEventListener(a, stop, { passive: true }));
    return () => { grown.disconnect(); acts.forEach((a) => feed.removeEventListener(a, stop)); };
  }, []);

  function onFeedScroll() {
    const el = scrollRef.current;
    if (!el) return;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  }

  function openPlanner() {
    retirePreview();
    setPlanProposal(null);
    setPlanAnchor((prev) => messagesRef.current[messagesRef.current.length - 1]?.id ?? prev);
    setPlanKey((k) => k + 1);
    setPlanOpen(true);
    revealPlanner.current = true;
  }

  // The card is drawn under the last message, usually below the visible area: bring it into view,
  // or the button looks as if it did nothing.
  useEffect(() => {
    const card = planRef.current;
    const feed = scrollRef.current;
    if (!revealPlanner.current || !card || !feed?.firstElementChild) return;
    revealPlanner.current = false;
    const show = () => card.scrollIntoView({ block: 'start' });
    show();
    // On a fresh page load, content above the card arrives late and pushes it down again. Follow it
    // for a moment, and stop at once when the user does anything.
    const resized = new ResizeObserver(show);
    resized.observe(feed.firstElementChild);
    const acts = ['pointerdown', 'wheel', 'touchmove', 'keydown'] as const;
    const stop = () => { resized.disconnect(); window.clearTimeout(timer); acts.forEach((a) => window.removeEventListener(a, stop)); };
    const timer = window.setTimeout(stop, 3000);
    acts.forEach((a) => window.addEventListener(a, stop, { passive: true }));
    return stop;
  }, [planKey, planOpen, flags.planner]);

  useEffect(() => {
    const onOpen = () => { if (flags.planner) openPlanner(); };
    window.addEventListener(OPEN_PLANNER_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PLANNER_EVENT, onOpen);
  });

  // Quantity changes from the cart panel use the same REST route and guards as MCP add_to_cart.
  // The server is the authority: a refused change (e.g. over a hard spending limit) leaves the cart
  // untouched, the panel re-reads it, and the reason is shown next to the cart. No optimistic update.
  async function setCartQuantity(dishId: string, quantity: number): Promise<string | null> {
    let error: string | null = null;
    try {
      const res = await fetch('/api/cart/items', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dish_id: dishId, quantity, mode: 'set' }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { message?: string };
        error = j.message ?? `The cart could not be changed (HTTP ${res.status}).`;
      } else {
        retirePreview(); // the cart changed, so any earlier preview no longer matches it
      }
    } catch {
      error = 'The cart could not be changed: the connection failed. Your cart was not changed.';
    }
    await refreshSidebars();
    return error;
  }

  // A tapped dish is an exact choice, so the model is not asked to find it again: the guarded cart
  // route adds it, and Genie shows the usual preview. Nothing is ordered without a confirmation.
  const picking = useRef(false);
  async function previewDish(dishId: string, dish: string, restaurant: string) {
    if (sending || picking.current) return;
    picking.current = true;
    try {
      const inCart = cart?.items.find((i) => i.dish_id === dishId)?.quantity;
      const error = inCart ? null : await setCartQuantity(dishId, 1);
      if (error) { addStatus(`Could not add ${dish}. ${error}`); return; }
      addStatus(`${dish} from ${restaurant} is in your cart.`);
      await sendMessage('Preview my order');
    } finally { picking.current = false; }
  }

  // Removes only the stated order limit; a meal-plan or group budget keeps applying.
  async function removeOrderLimit() {
    const res = await fetch('/api/cart/limit', { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) { addStatus('Could not remove the order limit. Please try again.'); return; }
    retirePreview(); // the server retired any preview made under the old limit
    addStatus('Order limit removed. Any meal-plan or group budget still applies.');
    await refreshSidebars();
  }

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
            content: `Live update · Order ${data.order_id} (${data.restaurant_name}): ${data.status.replace(/_/g, ' ').toLowerCase()}${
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
          ? `Order ${orderId} status: ${(data.status ?? 'CANCELLED').replace(/_/g, ' ').toLowerCase()}.`
          : `Could not cancel ${orderId}: ${data.message ?? 'Error'}`,
      },
    ]);
    await refreshSidebars();
  }

  const pendingDiet = useRef<{ target: Diet; original: string } | null>(null);

  /** Shows the user's words and Genie's reply for a turn the page answers itself. */
  function localTurn(userText: string, reply: Partial<ChatMsg> & { content: string }) {
    follow(); setAtBottom(true); setInput(''); voice.cancelVoiceInput(); setAgentState({});
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setMessages((prev) => [...prev, { id: `u-${id}`, role: 'user', content: userText }, { id: `a-${id}`, role: 'assistant', ...reply }]);
    voice.speakText(reply.content);
  }

  /** Saves the new diet, says so, then shows dishes that suit it or asks the original request again. */
  async function changeDiet(target: Diet, userText: string, original: string | null) {
    const from = profile?.diet as Diet | undefined;
    pendingDiet.current = null;
    if (picking.current) return;
    picking.current = true;
    let again = false;
    try {
      const res = await fetch('/api/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ diet: target }) }).catch(() => null);
      if (res?.status === 401) { router.push('/login'); return; }
      if (!res?.ok) { localTurn(userText, { content: `Sorry, I couldn't save that. Your preference is still **${from ? DIET_NAME[from] : 'the same'}**. Please try again.` }); return; }
      setProfile((p) => (p ? { ...p, diet: target } : p));
      const saved = `Done! I've changed your preference from **${from ? DIET_NAME[from] : 'your old one'}** to **${DIET_NAME[target]}** and saved it to your profile. Your allergies stay as they were.`;
      const cartNote = cart?.items.length ? ' Every dish in your cart is checked again before you can order.' : '';
      again = Boolean(original && isSpecific(original));
      let dishes: MenuItem[] = [];
      if (!again) {
        const menu = await fetch('/api/suggestions').then(async (r) => (r.ok ? ((await r.json()) as { menu?: MenuItem[] }).menu ?? [] : [])).catch(() => [] as MenuItem[]);
        const open = menu.filter((m) => m.from_inr !== null);
        const own = open.filter((m) => photoFor(m.dish)?.type === (target === 'nonveg' ? 'nonveg' : target === 'eggetarian' ? 'egg' : 'veg'));
        dishes = (own.length ? own : open).slice(0, 6);
      }
      localTurn(userText, {
        content: `${saved}${cartNote}${again ? ' Let me look for what you asked.' : dishes.length ? ` Here are some ${DIET_NAME[target].toLowerCase()} dishes you can order now. Tap one to see a preview:` : ' Tell me what you feel like eating.'}`,
        dishes,
      });
    } finally { picking.current = false; }
    if (again) await sendMessage(original!, true);
  }

  function answerDiet(offer: { target: Diet; original: string }, yes: boolean, userText?: string) {
    if (sending) return;
    if (yes) { void changeDiet(offer.target, userText ?? `Switch to ${DIET_NAME[offer.target]}`, offer.original); return; }
    pendingDiet.current = null;
    const now = profile ? DIET_NAME[profile.diet as Diet] : 'the same';
    localTurn(userText ?? `Stay ${now}`, { content: `No problem, your preference stays **${now}**. What would you like to eat?` });
  }

  /** True when the message was about the saved diet and has been handled here. */
  function handledDiet(text: string): boolean {
    if (!profile) return false;
    const current = profile.diet as Diet;
    const pending = pendingDiet.current;
    pendingDiet.current = null;
    const answer = pending && dietAnswer(text);
    if (pending && answer) { answerDiet(pending, answer === 'yes', text); return true; }
    const wish = dietWish(text, current);
    if (!wish) return false;
    if (wish.target === current) { localTurn(text, { content: `Your preference is already **${DIET_NAME[current]}**, so there's nothing to change. What would you like to eat?` }); return true; }
    if (wish.kind === 'change') { void changeDiet(wish.target, text, null); return true; }
    pendingDiet.current = { target: wish.target, original: text };
    localTurn(text, {
      content: `Your saved preference is **${DIET_NAME[current]}**, so I only show ${DIET_NAME[current].toLowerCase()} food. Would you like me to change it to **${DIET_NAME[wish.target]}**?`,
      dietOffer: { ...pendingDiet.current, asked: true },
    });
    return true;
  }

  async function sendMessage(text: string, dietSettled = false) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    if (!dietSettled && handledDiet(trimmed)) return;
    const blockedBy = !dietSettled && profile ? dietForDish(trimmed, profile.diet as Diet) : null;
    voice.cancelVoiceInput();
    lastUserText.current = trimmed;
    setAtBottom(true);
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
            showCartWithoutBudget(payload.cart);
          } else if (payload.type === 'preview_shown' && payload.preview?.safety_receipt) {
            const receipt = payload.preview.safety_receipt;
            const evidence = payload.evidence ?? null;
            const assistantSaw = payload.assistant_saw ?? null;
            const withheldFlags = payload.withheld_description_flags ?? [];
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, receipt, evidence, assistantSaw, withheldFlags } : m)));
          } else if (payload.type === 'plan_proposed' && payload.proposal) {
            setPlanAnchor(assistantId);
            setPlanInitial({ ...payload.proposal.request });
            setPlanProposal(payload.proposal);
            setPlanKey((k) => k + 1);
            setPlanOpen(true);
            retirePreview(); // planning is an intervening request: no earlier Confirm button stays live
          } else if (payload.type === 'plan_form' && payload.prefill) {
            setPlanAnchor(assistantId);
            setPlanInitial(payload.prefill);
            setPlanProposal(null);
            setPlanKey((k) => k + 1);
            setPlanOpen(true);
            retirePreview(); // planning is an intervening request: no earlier Confirm button stays live
          } else if (payload.type === 'order_placed' && payload.order?.order_id) {
            subscribeOrderStream(payload.order.order_id);
            setCelebrate((n) => n + 1);
          } else if (payload.type === 'text_delta' && payload.text) {
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: payload.text! } : m)));
          } else if (payload.type === 'done') {
            if (scrollRef.current && scrollRef.current.scrollHeight - scrollRef.current.scrollTop - scrollRef.current.clientHeight < 160) follow();
            if (payload.state) setAgentState(payload.state);
            if (payload.reply) voice.speakText(payload.reply);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: payload.reply ?? m.content,
                      dietOffer: blockedBy ? { target: blockedBy, original: trimmed, asked: false } : undefined,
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
      // The stream closed without a reply (for example a server time limit): never leave "Thinking".
      setMessages((prev) => prev.map((m) => (m.id === assistantId && m.content === 'Thinking...'
        ? { ...m, content: 'Error: The reply was interrupted. Check your cart, then try again.' } : m)));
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

  messagesRef.current = messages;
  // The binding hard limit comes from the server's cart summary (same rows that enforce it).
  const hardLimit = cart?.budget?.kind === 'hard' && cart.budget.limit_inr !== null ? cart.budget : null;
  const confirmReady = !sending && agentState.previewShownInPriorTurn === true && typeof agentState.previewTotalInr === 'number';
  const DIET: Record<string, string> = { veg: 'Veg', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-veg' };

  return (
    <main id="main" className="bright grid h-[calc(100dvh-3.5rem)] w-full grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_390px] lg:grid-rows-1">
      {celebrate > 0 && <Confetti key={celebrate} />}
      <div className="min-h-0 bg-marigold lg:order-2 lg:overflow-y-auto scroll-thin">
        <ChatSidebars
          cart={cart}
          untrustedDesc={untrustedDesc}
          orders={orders}
          onLoadUntrustedDescription={(id) => void loadUntrustedDescription(id)}
          onWatchOrder={subscribeOrderStream}
          onCancelOrder={(id) => void cancelOrderById(id)}
          onSetQuantity={attachedPlan?.source === 'group' ? undefined : setCartQuantity}
          onRemoveLimit={() => void removeOrderLimit()}
          planNote={attachedPlan ? (attachedPlan.source === 'group' ? 'Imported group order: locked against edits until the host reopens the group.' : `Follows your ${attachedPlan.label}.`) : null}
        />
      </div>

      <section className="relative flex min-h-0 min-w-0 flex-col lg:order-1" aria-label="Conversation with Genie">
        {/* Conversation header */}
        <div className="flex items-center gap-3 border-b border-white/[0.06] px-3 py-2.5 sm:px-5">
          <GenieAvatar size={36} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[15px] font-bold leading-tight text-fg">Genie</h1>
            <p className="truncate text-xs text-subtle">
              {profile
                ? `${DIET[profile.diet] ?? profile.diet} · ${profile.city} · ₹${profile.default_budget.toLocaleString('en-IN')} budget${profile.allergens.length ? ` · no ${profile.allergens.join(', ').replace(/_/g, ' ')}` : ''}${hardLimit ? ` · ${hardLimit.label?.toLowerCase()} ₹${hardLimit.limit_inr!.toLocaleString('en-IN')}` : ''}`
                : 'Loading your preferences…'}
            </p>
          </div>
          {usual && usual.is_open && (
            <button type="button" onClick={() => void sendMessage('Order my usual')} className="hidden h-9 items-center gap-1.5 rounded-full border border-ok/30 px-3 text-xs font-medium text-ok hover:bg-ok/10 sm:flex">
              <Icon name="receipt" size={14} />Your usual from {usual.restaurant_name}?
            </button>
          )}
          {flags.planner && (
            <button type="button" onClick={openPlanner} className="btn btn-secondary h-9 rounded-full px-3 text-xs">
              <Icon name="plan" size={15} className="text-brand-300" />Plan a meal
            </button>
          )}
        </div>

        {(syncNotice || offline) && (
          <div role="status" aria-live="polite" className="flex items-center gap-2 border-b border-sky-400/20 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
            <Icon name="info" size={14} />{offline ? 'Offline. Showing the last confirmed cart; it will refresh when you reconnect.' : syncNotice}
          </div>
        )}

        {attachedPlan && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-400/20 bg-brand-500/[0.07] px-4 py-2 text-xs text-brand-100">
            <span className="flex items-start gap-2">
              <Icon name="leaf" size={14} className="mt-px text-brand-300" />
              <span>
                {attachedPlan.source === 'group'
                  ? 'Your cart holds an imported group order. It is locked until you reopen or abandon the group; preview and confirm it here as usual.'
                  : `Cart follows a ${attachedPlan.label}: every dish must suit every diner${attachedPlan.label.includes('cap') ? ' and fit the cap' : ''}.`}
              </span>
            </span>
            {attachedPlan.source === 'group' && attachedPlan.group_id && (
              <a href={`/groups/${attachedPlan.group_id}`} className="rounded-lg border border-brand-400/40 px-2.5 py-1 font-medium hover:bg-brand-500/10">Open group</a>
            )}
            {attachedPlan.source === 'plan' && (
              <button type="button" onClick={() => void leaveAttachedPlan()} className="rounded-lg border border-brand-400/40 px-2.5 py-1 font-medium hover:bg-brand-500/10">Leave plan</button>
            )}
          </div>
        )}

        <div ref={scrollRef} onScroll={onFeedScroll} className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          <MessageFeed
            messages={messages}
            expandedTrace={expandedTrace}
            onToggleTrace={(id) => setExpandedTrace((prev) => ({ ...prev, [id]: !prev[id] }))}
            onShowRestaurantText={(id) => void loadUntrustedDescription(id)}
            endRef={endRef}
            onRetry={lastUserText.current ? () => void sendMessage(lastUserText.current) : undefined}
            onDish={(id, dish, restaurant) => void previewDish(id, dish, restaurant)}
            onDiet={(offer, yes) => answerDiet(offer, yes)}
            dietName={profile ? DIET_NAME[profile.diet as Diet] ?? '' : ''}
            welcome={
              <WelcomeState
                key={profile?.diet ?? 'loading'}
                profile={profile}
                onPrompt={(t) => void sendMessage(t)}
                onDish={(id, dish, restaurant) => void previewDish(id, dish, restaurant)}
                usualLabel={usual && usual.is_open ? `Order my usual from ${usual.restaurant_name}` : null}
                onUsual={() => void sendMessage('Order my usual')}
              />
            }
            renderAfter={(id) => (planOpen && flags.planner && id === planAnchor ? (
              <div ref={planRef} className="mt-3 scroll-mt-3">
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
              </div>
            ) : null)}
          />
        </div>

        <div className="relative mx-auto w-full max-w-3xl px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-5">
          {!atBottom && (
            <button type="button" onClick={() => { setAtBottom(true); endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }}
              className="absolute -top-10 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-ink-800 px-3 py-1.5 text-xs font-medium text-fg shadow-lift ring-1 ring-white/10 animate-fade">
              <Icon name="down" size={14} />Latest
            </button>
          )}
          {confirmReady && (
            <div role="group" aria-label="Order confirmation" className="surface-raised mb-2 flex flex-wrap items-center gap-3 p-3 outline-3 outline-marigold plate-in">
              <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-xl ${agentState.previewRequiresHighValueAck ? 'bg-bad/10 text-bad' : 'bg-brand-500/10 text-brand-300'}`}>
                <Icon name={agentState.previewRequiresHighValueAck ? 'alert' : 'receipt'} size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-fg">
                  {agentState.previewRequiresHighValueAck
                    ? (agentState.highValueAskedInPriorTurn ? 'Final confirmation for a high-value order' : 'High-value order: review first')
                    : 'Ready to place this order?'}
                </p>
                <p className="text-xs text-subtle">
                  {agentState.previewRequiresHighValueAck && !agentState.highValueAskedInPriorTurn
                    ? 'Orders above ₹2,000 need a second confirmation with the exact amount.'
                    : 'Only this confirmation places the order, once. Changing the cart cancels it.'}
                </p>
              </div>
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <button type="button" onClick={() => void sendMessage('No')} className="btn btn-ghost h-10 px-3">Keep in cart</button>
                <button
                  type="button"
                  onClick={() => void sendMessage(agentState.highValueAskedInPriorTurn ? `yes, confirm ₹${agentState.previewTotalInr}` : 'yes')}
                  className="btn btn-primary h-10 flex-1 px-4 sm:flex-none"
                >
                  {agentState.previewRequiresHighValueAck && !agentState.highValueAskedInPriorTurn ? 'Review high-value order' : 'Confirm order'} · ₹{String(agentState.previewTotalInr)}
                </button>
              </div>
            </div>
          )}
          {voice.voiceNotice && (
            <p className="mb-2 flex items-center gap-2 rounded-xl bg-warn/10 px-3 py-2 text-xs text-warn" role="status"><Icon name="info" size={14} />{voice.voiceNotice}</p>
          )}
          <Composer
            value={input}
            onChange={(v) => { voice.cancelVoiceInput(); setInput(v); }}
            onSend={() => void sendMessage(input)}
            sending={sending}
            listening={voice.listening}
            speakReplies={voice.speakReplies}
            voiceInSupported={voice.voiceInSupported}
            voiceOutSupported={voice.voiceOutSupported}
            onToggleMic={() => { if (!voice.listening) typedBeforeVoice.current = input; voice.toggleVoiceInput(); }}
            onToggleSpeak={voice.toggleSpeakReplies}
          />
          <p className="mt-1.5 hidden text-center text-[11px] text-subtle sm:block">Genie always shows a preview and asks before placing an order. Orders are simulated.</p>
        </div>
      </section>
    </main>
  );
}
