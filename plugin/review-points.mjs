// Kept pure for the panel and the worker. A summary of the PR is not the review inventory.
export function reviewPoints(review) {
  if (!review?.complete) return []
  const threads = review.threads.filter(thread => !thread.isResolved && thread.messages.length).map(thread => ({
    id: thread.id, kind: 'thread', path: thread.path || '', line: thread.line || 0,
    author: thread.messages[0].author, text: thread.messages.map(m => m.body).join('\n\n'),
    version: thread.messages.map(m => [m.id,m.updatedAt]), withheld: thread.messages.some(m => m.withheld || m.body.startsWith('Texto retido:')),
  }))
  const notes = (rows, kind) => rows.filter(m => m.body?.trim()).map(m => ({
    id: m.id, kind, path: '', line: 0, author: m.author, text: m.body, version: [[m.id,m.updatedAt]], withheld: m.withheld || m.body.startsWith('Texto retido:'),
  }))
  const latest = new Map()
  for (const row of review.reviews) {
    if (['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(row.state)) latest.set(row.author || row.id,row)
  }
  const active = review.reviews.filter(row => row.state === 'COMMENTED' ||
    (row.state === 'CHANGES_REQUESTED' && latest.get(row.author || row.id)?.id === row.id))
  return [...threads, ...notes(active, 'review'), ...notes(review.comments, 'comment')]
}

export function selectedPoints(job) {
  const round = job.reviewRounds?.findLast(row => row.source === 'pull-request')
  return (round?.source === 'pull-request' ? round.comments.filter(row => row.pointId) : job.initialReview ?? [])
}
