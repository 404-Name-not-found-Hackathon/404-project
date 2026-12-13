// HypeMap AI conversations, stored per user (db.chats): the chat pop-up picks up where the artist left off,
// on any device. Only the owner can list, open or delete their conversations.
// A conversation: { id, ownerId, title, createdAt, updatedAt, messages: [{ role, content, at, planId?, next?, source?, stopped? }] }

const MAX_PER_USER = 30;     // oldest conversations go first
const MAX_MESSAGES = 120;    // per conversation, oldest go first
const MAX_LEN = 8000;        // characters per stored message
const HISTORY = 12;          // messages sent to the model

const clean = s => String(s ?? '').replace(/\r/g, '').slice(0, MAX_LEN);
const titleFrom = text => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 57).trim()}…` : t || 'New chat'; };

function list(store, ownerId) {
  return Object.values(store).filter(c => c.ownerId === ownerId).sort((a, b) => b.updatedAt - a.updatedAt)
    .map(c => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messages: c.messages.length }));
}
const get = (store, id, ownerId) => { const c = typeof id === 'string' && store[id]; return c && c.ownerId === ownerId ? c : null; };

function create(store, ownerId, firstText, id, now = Date.now()) {
  const c = { id, ownerId, title: titleFrom(firstText), createdAt: now, updatedAt: now, messages: [] };
  store[id] = c;
  const mine = Object.values(store).filter(x => x.ownerId === ownerId).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const old of mine.slice(MAX_PER_USER)) delete store[old.id];
  return c;
}
function append(c, msg, now = Date.now()) {
  const m = { role: msg.role === 'user' ? 'user' : 'assistant', content: clean(msg.content), at: now };
  for (const k of ['planId', 'next', 'source', 'stopped']) if (msg[k] != null && msg[k] !== false) m[k] = msg[k];
  c.messages.push(m);
  if (c.messages.length > MAX_MESSAGES) c.messages.splice(0, c.messages.length - MAX_MESSAGES);
  c.updatedAt = now;
  return m;
}
// "Try again": drop the answer(s) after the last question so it can be asked again. -> the question, or null
function dropLastAnswer(c) {
  while (c.messages.length && c.messages[c.messages.length - 1].role === 'assistant') c.messages.pop();
  const last = c.messages[c.messages.length - 1];
  return last && last.role === 'user' ? last : null;
}
function remove(store, id, ownerId) { if (!get(store, id, ownerId)) return false; delete store[id]; return true; }

// What the model sees: the last messages, each plan written out with its status, so it can change a plan
// that was not applied yet and never repeat one that was.
function historyForModel(c, plans, describe = a => a.type) {
  return c.messages.filter(m => m.content || m.planId).slice(-HISTORY).map(m => {
    const pl = m.planId && plans[m.planId];
    const note = pl ? `\n\n(Plan ${pl.status === 'applied' ? 'applied' : pl.status === 'draft' ? 'proposed, not applied yet' : pl.status}: ${pl.actions.map(describe).join('; ') || 'no actions'})` : '';
    return { role: m.role, content: (m.content || '') + note };
  }).filter(m => m.content.trim());
}

module.exports = { list, get, create, append, dropLastAnswer, remove, historyForModel, titleFrom, MAX_PER_USER, MAX_MESSAGES };
