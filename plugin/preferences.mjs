export function preferences(stored) {
  return {
    auto: stored?.auto !== false,
    interval: [30, 60, 120].includes(stored?.interval) ? stored.interval : 30,
  }
}
