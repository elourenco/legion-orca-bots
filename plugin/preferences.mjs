export function preferences(stored) {
  return {
    auto: stored?.auto !== false,
    interval: [30, 60, 120].includes(stored?.interval) ? stored.interval : 30,
    activity: ['open', 'closed'].includes(stored?.activity) ? stored.activity : 'auto',
  }
}

export function refreshDelay({ auto, interval }, { closed, paged, retry }) {
  if (!auto || closed || paged) return null
  return Math.min(120, interval * 2 ** retry) * 1000
}

export function initialActivity(activity) {
  // Leaving this unset lets the item decide once its milestones are available.
  return activity === 'auto' ? undefined : activity === 'open'
}
