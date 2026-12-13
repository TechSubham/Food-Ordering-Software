import { useEffect, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import { Bot, LoaderCircle, MessageCircle, Send, Trash2, X } from 'lucide-react';
import { useAuth } from '@/contexts/authContext';
import { auth } from '@/firebase/firebase';
import { addToCart, addItemsToCart, removeFromCart, updateQuantity } from '@/redux/cartSlice';
import { calculateServiceCharge } from '@/lib/cartPricing';
import api from '@/services/axiosInstance';

const categories = ['Meals', 'Beverages', 'Snacks', 'Combos'];
const shortcuts = [
  ['For you', 'For you'],
  ['Recent orders', 'Show my recent orders'],
  ['This month’s spending', 'How much did I spend this month?'],
  ['Buy again', 'Buy again'],
  ['My cart', 'Show my cart'],
  ...categories.map((category) => [category, `Show ${category.toLowerCase()}`]),
];
const actions = [
  'Reorder my last order',
  'Check item availability',
  'Add an item to my cart',
  'Remove an item from my cart',
  'Show my pending payments',
  'Draft a Contact Us message',
];
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const cartRequest = /^(?:(?:(?:show|view|review|list)(?: me)?|what(?:'s| is) in) )?(?:(?:my|the) )?cart(?: total)?[?.!]?$/i;
const clearRequest = /^clear (?:the |my )?(?:chat|conversation)[.!]?$/i;
const errorMessage = (error, fallback) =>
  error.code === 'ERR_API_URL_MISSING' ? error.message : error.response?.data?.message || fallback;

function applyCartAction(store, action) {
  const cart = store.getState().cart.items;
  if (action.type === 'add' || action.type === 'reorder') {
    const lines = action.type === 'add' ? [action] : action.items;
    const items = lines.map(({ item: { id, category, name, selling_price, image_url }, quantity }) => ({
      id, category, name, selling_price, image_url, quantity,
    }));
    const conflict = items.find((item) => cart.some((current) =>
      current.id === item.id && current.category === item.category &&
      Number(current.selling_price) !== Number(item.selling_price),
    ));
    if (conflict) {
      return `${conflict.name} is already in your cart at an older price. Remove that cart line before adding it at the current price.`;
    }
    if (action.type === 'reorder') {
      store.dispatch(addItemsToCart(items));
      return 'Added the items from your previous order to your cart. You can review them before checkout.';
    }
    store.dispatch(addToCart(items[0]));
    return `Added ${items[0].quantity} × ${items[0].name} to your cart.`;
  }

  const { id, category, quantity, previousQuantity } = action;
  const current = cart.find((item) => item.id === id && item.category === category);
  if (!current || current.quantity !== previousQuantity) {
    return 'Your cart changed while you were reviewing this request. Please ask again.';
  }
  if (quantity === current.quantity) {
    store.dispatch(removeFromCart({ id, category }));
  } else {
    store.dispatch(updateQuantity({ id, category, quantity: current.quantity - quantity }));
  }
  return `Removed ${quantity} × ${current.name} from your cart.`;
}

export default function ShoppingAssistant() {
  const { currentUser } = useAuth();
  return currentUser?.uid ? <AssistantChat key={currentUser.uid} uid={currentUser.uid} /> : null;
}

/* eslint-disable react/prop-types -- The account ID is supplied by the auth context. */
function AssistantChat({ uid }) {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [proposal, setProposal] = useState(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(null);
  const history = useRef([]);
  const log = useRef(null);
  const launcher = useRef(null);
  const panel = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) (inputRef.current?.disabled ? panel.current : inputRef.current)?.focus();
  }, [open]);

  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, messages, proposal, busy]);

  function append(role, content, details) {
    setMessages((current) => [...current, { role, content, ...details }]);
  }

  function begin() {
    if (inFlight.current || auth.currentUser?.uid !== uid) return null;
    const request = new AbortController();
    inFlight.current = request;
    setBusy(true);
    return request;
  }

  function finish(request) {
    if (inFlight.current !== request) return;
    inFlight.current = null;
    setBusy(false);
  }

  function clearChat() {
    if (inFlight.current && proposal) return;
    inFlight.current?.abort();
    inFlight.current = null;
    history.current = [];
    setMessages([]);
    setInput('');
    setProposal(null);
    setBusy(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function send(content, selection) {
    const message = content.trim();
    if (clearRequest.test(message)) return clearChat();
    if (!message || proposal) return;
    const request = begin();
    if (!request) return;
    setInput('');
    append('user', message);
    const { items, totalAmount } = store.getState().cart;
    if (!selection && cartRequest.test(message)) {
      const fee = calculateServiceCharge(totalAmount);
      append('assistant', items.length
        ? `Cart total: ${money.format(totalAmount + fee)}\nSubtotal ${money.format(totalAmount)} · Service charge ${money.format(fee)}`
        : 'Your cart is empty. Choose a menu category to find something to add.',
        { items: items.map((item) => ({
          ...item,
          price: money.format(item.selling_price * item.quantity),
        })), itemAction: 'remove' });
      history.current = [];
      finish(request);
      return;
    }
    history.current = [...history.current, message].slice(-8);
    const cart = items.map(({ id, name, category, quantity }) => ({
      id, name, category, quantity,
    }));
    try {
      const { data } = await api.post('assistant/chat', { messages: history.current, cart, selection }, { signal: request.signal });
      if (request.signal.aborted || auth.currentUser?.uid !== uid) return;
      append('assistant', data.message, { items: data.items, itemAction: 'add', orders: data.orders });
      setProposal(data.proposal || null);
    } catch (error) {
      if (!request.signal.aborted) {
        append('assistant', errorMessage(error, 'I could not reach the assistant. Please try again.'));
      }
    } finally {
      finish(request);
    }
  }

  async function approve() {
    if (!proposal) return;
    const request = begin();
    if (!request) return;
    try {
      const { data } = await api.post('assistant/approve', { token: proposal.token });
      if (auth.currentUser?.uid !== uid) return;
      const message = data.cartAction ? applyCartAction(store, data.cartAction) : data.message;
      append('assistant', message);
      setProposal(null);
    } catch (error) {
      if ([400, 403, 409, 410].includes(error.response?.status)) setProposal(null);
      append('assistant', errorMessage(error, 'The approval could not be confirmed. You can try again.'));
    } finally {
      finish(request);
    }
  }

  function cancel() {
    if (inFlight.current) return;
    setProposal(null);
    history.current = [];
    append('assistant', 'Cancelled.');
  }

  function close() {
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }

  return (
    <div className="fixed bottom-24 right-4 z-40 sm:bottom-6 sm:right-6">
      {open ? (
        <section
          ref={panel}
          tabIndex={-1}
          aria-label="EasyEats assistant"
          id="shopping-assistant"
          onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
          className="flex h-[30rem] max-h-[calc(100dvh-7rem)] w-[min(25rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white text-gray-900 shadow-2xl outline-none"
        >
          <header className="flex shrink-0 items-center gap-3 bg-emerald-800 px-4 py-3 text-white">
            <Bot aria-hidden="true" size={22} />
            <h2 className="flex-1 font-semibold">EasyEats assistant</h2>
            <button
              type="button"
              aria-label="Clear chat"
              title="Clear chat"
              onClick={clearChat}
              disabled={(busy && Boolean(proposal)) || !(messages.length || input || proposal)}
              className="rounded-md p-2 hover:bg-white/10 disabled:opacity-50"
            >
              <Trash2 aria-hidden="true" size={17} />
            </button>
            <button type="button" aria-label="Close assistant" onClick={close} className="rounded-md p-2 hover:bg-white/10">
              <X aria-hidden="true" size={18} />
            </button>
          </header>
          <div ref={log} role="log" aria-label="Conversation" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="space-y-3 text-sm">
                <p>Find something new, or reorder from your receipts.</p>
                <div className="flex flex-wrap gap-2">
                  {actions.map((action) => (
                    <button type="button" key={action} onClick={() => send(action)} className="rounded-full border border-emerald-200 px-3 py-1.5 text-emerald-800 hover:bg-emerald-50">
                      {action}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map(({ role, content, items, itemAction, orders }, index) => (
              <div key={index} className={`max-w-[92%] space-y-2 ${role === 'user' ? 'self-end' : 'self-start'}`}>
                <p className={`whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm ${role === 'user' ? 'bg-emerald-800 text-white' : 'bg-gray-100'}`}>
                  <span className="sr-only">{role === 'user' ? 'You: ' : 'Assistant: '}</span>{content}
                </p>
                {items?.length > 0 && (
                  <ul className="space-y-1.5">
                    {items.map(({ id, category, name, price, quantity }) => (
                      <li key={`${category}-${id}`} className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-medium">{quantity ? `${quantity} × ` : ''}{name}</p>
                          <p className="text-xs text-gray-600">{price}</p>
                        </div>
                        <button
                          type="button"
                          aria-label={`${itemAction === 'add' ? 'Add' : 'Remove'} ${name}`}
                          disabled={busy || Boolean(proposal)}
                          onClick={() => send(
                            `${itemAction === 'add' ? 'Add' : 'Remove'} ${name} (${category})`,
                            { action: itemAction, id, category },
                          )}
                          className="shrink-0 rounded-md border border-emerald-200 px-2.5 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                        >
                          {itemAction === 'add' ? 'Add' : 'Remove'}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {orders?.length > 0 && (
                  <ul className="space-y-1.5">
                    {orders.map(({ reference, title, contents }) => (
                      <li key={reference} className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-medium">{title}</p>
                          {contents && <p className="break-words text-xs text-gray-600">{contents}</p>}
                        </div>
                        <button
                          type="button"
                          aria-label={`Reorder ${title}`}
                          disabled={busy || Boolean(proposal)}
                          onClick={() => send(`Reorder order ${reference}`)}
                          className="shrink-0 rounded-md border border-emerald-200 px-2.5 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                        >
                          Reorder
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {proposal && (
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm">
                {proposal.sender && <p className="break-words text-xs text-gray-700">From {proposal.sender}</p>}
                <p className="break-words font-semibold">{proposal.title}</p>
                {proposal.body && <p className="whitespace-pre-wrap break-words">{proposal.body}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" disabled={busy} onClick={approve} className="rounded-md bg-emerald-800 px-3 py-2 font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">
                    {proposal.sender ? 'Approve and send' : 'Approve cart change'}
                  </button>
                  <button type="button" disabled={busy} onClick={cancel} className="rounded-md border border-emerald-300 px-3 py-2 font-semibold text-emerald-900 hover:bg-white disabled:opacity-50">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {busy && (
              <p className="flex items-center gap-2 text-sm text-gray-600">
                <LoaderCircle aria-hidden="true" size={16} className="motion-safe:animate-spin" />
                {proposal ? 'Confirming…' : 'Checking…'}
              </p>
            )}
          </div>
          <div aria-label="Assistant shortcuts" className="flex shrink-0 gap-2 overflow-x-auto border-t border-gray-200 px-3 pt-2.5">
            {shortcuts.map(([label, command]) => (
              <button
                type="button"
                key={label}
                disabled={busy || Boolean(proposal)}
                onClick={() => send(command)}
                className="shrink-0 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
          <form onSubmit={(event) => { event.preventDefault(); send(input); }} className="flex shrink-0 gap-2 p-3">
            <textarea
              ref={inputRef}
              aria-label="Message"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  send(input);
                }
              }}
              placeholder={proposal ? 'Approve or cancel the request' : 'Ask EasyEats…'}
              maxLength={2000}
              rows={1}
              disabled={Boolean(proposal)}
              className="min-w-0 flex-1 resize-none rounded-md border border-gray-300 px-3 py-2 text-base focus:border-emerald-700 focus:outline-none disabled:bg-gray-50"
            />
            <button type="submit" aria-label="Send message" disabled={busy || Boolean(proposal) || !input.trim()} className="rounded-md bg-emerald-800 px-3 text-white hover:bg-emerald-900 disabled:opacity-50">
              <Send aria-hidden="true" size={18} />
            </button>
          </form>
        </section>
      ) : (
        <button ref={launcher} type="button" onClick={() => setOpen(true)} aria-expanded={open} className="flex items-center gap-2 rounded-full bg-emerald-800 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-emerald-900">
          <MessageCircle aria-hidden="true" size={19} />
          Ask EasyEats
        </button>
      )}
    </div>
  );
}
