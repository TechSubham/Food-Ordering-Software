import { useEffect, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import { Bot, LoaderCircle, MessageCircle, Send, Trash2, X, Sparkles, ArrowUpRight, RotateCcw, Wallet, Coffee, Utensils, Cookie, Layers, ShoppingBag, Grid2X2, Maximize2, Minimize2, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/authContext';
import { auth } from '@/firebase/firebase';
import { addToCart, addItemsToCart, removeFromCart, updateQuantity } from '@/redux/cartSlice';
import { calculateServiceCharge } from '@/lib/cartPricing';
import api from '@/services/axiosInstance';
import './ShoppingAssistant.css';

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
  ['Reorder my last order', 'Your usual, a little quicker', RotateCcw],
  ['Show my pending payments', 'Keep track of your orders', Wallet],
  ['Check item availability', 'Find your next favourite', ShoppingBag],
  ['Draft a Contact Us message', 'A little help from the team', MessageCircle],
];
const categoryIcons = { Meals: Utensils, Beverages: Coffee, Snacks: Cookie, Combos: Layers };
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
  const [expanded, setExpanded] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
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
    if (open && log.current) log.current.scrollTop = messages.length ? log.current.scrollHeight : 0;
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
    setShowShortcuts(false);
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
    <div className="eats-chat">
      {open ? (
        <section
          ref={panel}
          tabIndex={-1}
          aria-label="EasyEats assistant"
          id="shopping-assistant"
          onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
          className={expanded ? "eats-panel eats-panel-expanded" : "eats-panel"}
        >
          <header className="eats-header">
            <div className="eats-avatar"><Bot aria-hidden="true" size={23} /></div>
            <div className="eats-heading"><h2>EasyEats assistant</h2><p>Your food & order companion</p></div>
            <button type="button" aria-label={expanded ? 'Compact chat' : 'Expand chat'} title={expanded ? 'Compact chat' : 'Expand chat'} onClick={() => setExpanded(!expanded)} className="eats-icon-button eats-expand">
              {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>
            <button
              type="button"
              aria-label="Clear chat"
              title="Clear chat"
              onClick={clearChat}
              disabled={(busy && Boolean(proposal)) || !(messages.length || input || proposal)}
              className="eats-icon-button"
            >
              <Trash2 aria-hidden="true" size={17} />
            </button>
            <button type="button" aria-label="Close assistant" onClick={close} className="eats-icon-button">
              <X aria-hidden="true" size={18} />
            </button>
          </header>
          <div ref={log} role="log" aria-label="Conversation" className="eats-conversation">
            {messages.length === 0 && (
              <div className="eats-welcome">
                <h3>What sounds good?</h3>
                <p>Find something new, or reorder from your receipts.</p>
                <div className="eats-categories" aria-label="Browse the menu">
                  {categories.map((category) => {
                    const Icon = categoryIcons[category];
                    return <button type="button" key={category} onClick={() => send('Show ' + category.toLowerCase())} disabled={busy}>
                      <span><Icon size={22} aria-hidden="true" /></span>{category}
                    </button>;
                  })}
                </div>
                <div className="eats-starters">
                  {actions.map(([action, description, Icon]) => (
                    <button type="button" key={action} aria-label={action} onClick={() => send(action)} disabled={busy}>
                      <Icon size={18} aria-hidden="true" />
                      <span><strong>{action}</strong><small>{description}</small></span>
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map(({ role, content, items, itemAction, orders }, index) => (
              <div key={index} className={'eats-message eats-message-' + role}>
                {role === 'assistant' && <span className="eats-message-label"><Sparkles size={12} aria-hidden="true" /> EasyEats</span>}
                <p className="eats-bubble">
                  <span className="sr-only">{role === 'user' ? 'You: ' : 'Assistant: '}</span>{content}
                </p>
                {items?.length > 0 && (
                  <ul className="eats-cards">
                    {items.map(({ id, category, name, price, quantity }) => (
                      <li key={`${category}-${id}`} className="eats-card">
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
                          className="eats-card-action"
                        >
                          {itemAction === 'add' ? 'Add' : 'Remove'}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {orders?.length > 0 && (
                  <ul className="eats-cards">
                    {orders.map(({ reference, title, contents }) => (
                      <li key={reference} className="eats-card">
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-medium">{title}</p>
                          {contents && <p className="break-words text-xs text-gray-600">{contents}</p>}
                        </div>
                        <button
                          type="button"
                          aria-label={`Reorder ${title}`}
                          disabled={busy || Boolean(proposal)}
                          onClick={() => send(`Reorder order ${reference}`)}
                          className="eats-card-action"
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
              <div className="eats-approval">
                <span className="eats-approval-label"><ShieldCheck size={16} aria-hidden="true" /> Your approval</span>
                {proposal.sender && <p className="break-words text-xs text-gray-700">From {proposal.sender}</p>}
                <p className="break-words font-semibold">{proposal.title}</p>
                {proposal.body && <p className="whitespace-pre-wrap break-words">{proposal.body}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" disabled={busy} onClick={approve} className="eats-primary">
                    {proposal.sender ? 'Approve and send' : 'Approve cart change'}
                  </button>
                  <button type="button" disabled={busy} onClick={cancel} className="eats-secondary">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {busy && (
              <p className="eats-busy" role="status">
                <LoaderCircle aria-hidden="true" size={16} className="motion-safe:animate-spin" />
                {proposal ? 'Confirming…' : 'Checking…'}
              </p>
            )}
          </div>
          <footer className="eats-footer">
            <div className="eats-toolbar">
              <button type="button" className={showShortcuts ? 'eats-tools-toggle is-active' : 'eats-tools-toggle'} aria-expanded={showShortcuts} aria-controls="eats-shortcuts" onClick={() => setShowShortcuts(!showShortcuts)}>
                <Grid2X2 size={15} aria-hidden="true" /> Explore
              </button>
              <button type="button" disabled={busy || Boolean(proposal)} onClick={() => send('Show my cart')} className="eats-cart-button"><ShoppingBag size={15} aria-hidden="true" /> My cart</button>
            </div>
            {showShortcuts && <div id="eats-shortcuts" aria-label="Assistant shortcuts" className="eats-shortcuts">
              {shortcuts.filter(([label]) => label !== 'My cart').map(([label, command]) => (
                <button type="button" key={label} disabled={busy || Boolean(proposal)} onClick={() => send(command)}>{label}<ArrowUpRight size={12} aria-hidden="true" /></button>
              ))}
            </div>}
          <form onSubmit={(event) => { event.preventDefault(); send(input); }} className="eats-composer">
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
              className="eats-input"
            />
            <button type="submit" aria-label="Send message" disabled={busy || Boolean(proposal) || !input.trim()} className="eats-send">
              <Send aria-hidden="true" size={18} />
            </button>
          </form>
          </footer>
        </section>
      ) : (
        <button ref={launcher} type="button" onClick={() => setOpen(true)} aria-expanded={open} className="eats-launcher">
          <span><Sparkles aria-hidden="true" size={20} /></span>
          Ask EasyEats
        </button>
      )}
    </div>
  );
}
