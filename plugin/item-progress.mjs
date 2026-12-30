// Only Items created by this delivery can be moved automatically. The chat
// owns questions, waiting reasons, cancellation and final closure.
export function itemProgress(job) {
  if (!job.intake?.ownsItem || !job.runId || !job.item?.uid) return null
  if (job.state === 'decision' || job.nodes.some(step =>
    step.state === 'unknown' && step.attempts.at(-1)?.startRequest?.needsDecision)) return 'needs_you'
  if (job.state === 'running' && !job.gate) return 'in_progress'
  return null
}

export async function projectItem(store, job, original, call, chatKey) {
  const desired = job.itemProgress
  if (!desired || desired !== itemProgress(job)) return
  const matches = item => item?.uid === job.item.uid && item.number === job.item.number &&
    item.owner?.botId === job.botId && !item.chat?.gone && !!job.chatId && chatKey(item.chat?.id) === chatKey(job.chatId)
  const current = () => store.job(job.domainId, job.id).version === job.version &&
    store.domain(job.domainId).botId === job.botId
  if (!matches(original) || !current() || original.status === desired) return
  // No paired/legacy fallback, no replacement of a person's edits. In particular,
  // never move a Needs You Item back to In Progress on a stale panel observation.
  if (!Number.isSafeInteger(original.version) || original.version < 1 ||
      !['planned', 'in_progress'].includes(original.status) || original.questions?.length) return 'pending'
  const show = async () => (await call(['bot','item','show',String(original.number)])).item
  try {
    await call(['bot','item','set',String(original.number),'--expected-version',String(original.version),
      '--status',desired.replace('_','-')])
  } catch {
    // A lost reply and a version conflict both require a read, never a forced write.
  }
  try {
    const actual = await show()
    return matches(actual) && current() && actual.status === desired ? 'confirmed' : 'pending'
  } catch { return 'pending' }
}
