export const defaultHostLimit = 3
export const maxHostLimit = 16
export const defaultTeamLimit = 3
export const maxTeamLimit = 10
export const routeLimits = Object.freeze([1, 2, 2, 3, 3])

const validLimit = (value, maximum) => Number.isSafeInteger(value) && value >= 1 && value <= maximum
export const validHostLimit = value => validLimit(value, maxHostLimit)
export const validTeamLimit = value => validLimit(value, maxTeamLimit)

export function executionCapacity({ teamLimit, hostLimit, levelLimit, routeLimit }) {
  const ceilings = { team: teamLimit, host: hostLimit, level: levelLimit, route: routeLimit }
  const limit = Math.min(...Object.values(ceilings))
  return { limit, factors: Object.keys(ceilings).filter(key => ceilings[key] === limit) }
}
