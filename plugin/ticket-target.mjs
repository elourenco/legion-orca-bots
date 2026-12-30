// The only mapped ticket transition is closing an explicitly linked GitHub
// issue in the same repository after the required PRs have been integrated.
export function issueTarget(source) {
  const match = /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/issues\/([1-9]\d*)\/?$/.exec(source ?? '')
  if (!match || !Number.isSafeInteger(+match[2])) return null
  return { repository:match[1].toLowerCase(), number:+match[2], url:source.replace(/\/$/,'') }
}
