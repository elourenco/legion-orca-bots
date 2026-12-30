// A legacy selection keeps its override, but contributes only one procedure.
export const canonicalSkill = name => name === 'legion-pull-request' ? 'legion-git-specialist' : name

export function skillSelections(names, overrides = {}) {
  const selected = new Map()
  for (const original of names) {
    const name = canonicalSkill(original)
    const overrideName = Object.hasOwn(overrides, original) ? original :
      Object.hasOwn(overrides, name) ? name :
      name === 'legion-git-specialist' && Object.hasOwn(overrides, 'legion-pull-request') ? 'legion-pull-request' : undefined
    const previous = selected.get(name)
    if (previous?.overrideName && overrideName && overrides[previous.overrideName] !== overrides[overrideName]) {
      throw new Error('skill-alias-conflict')
    }
    if (!previous || overrideName) selected.set(name, { name, ...(overrideName ? { overrideName } : {}) })
  }
  return [...selected.values()]
}
