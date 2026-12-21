import { chatKey, sideChat, verifyChatSession, boundSideChat as hasIntake } from './runtime.mjs'
import { requireState } from './store.mjs'

// Documents and quotes follow the verified intake. A side chat cannot claim
// an unbound panel delivery or take over another conversation's item.
export function boundSideChat(job, chat) {
  return hasIntake(job) && chatKey(job.chatId) === chatKey(chat.id) && sideChat(chat)
}

export async function verifyBoundChat(job, roster, call, signal) {
  const id = chatKey(job.chatId)
  requireState(id && !roster?.truncated && Array.isArray(roster?.chats), 'binding')
  const matches = roster.chats.filter(row => chatKey(row?.id) === id)
  const [chat] = matches
  requireState(matches.length === 1 && !chat.closed && (!chat.hostId || chat.hostId === 'local'), 'binding')
  if (chat.home === true && (chat.homeOf ?? 'owner') === 'owner') return
  requireState(boundSideChat(job, chat), 'binding')
  await verifyChatSession(call, id, signal)
}
