// O provedor do repositório, pela URL do remoto. O Legion publica em qualquer um: o que muda é quem cria a
// revisão e o que dá para ler dela. Um adaptador novo entra aqui.
const kinds = [
  ['github', host => host === 'github.com'],
  ['gitlab', host => host === 'gitlab.com' || /(?:^|\.)gitlab\./.test(host)],
  ['azure', host => ['dev.azure.com', 'ssh.dev.azure.com'].includes(host) || host.endsWith('.visualstudio.com')],
  ['bitbucket', host => host === 'bitbucket.org'],
  ['gitea', host => host === 'codeberg.org' || /(?:^|\.)(?:gitea|forgejo)\./.test(host)],
  ['github-enterprise', host => /(?:^|\.)github\./.test(host)],
]

export function hostOf(remote) {
  const text = String(remote ?? '').trim()
  const parts = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|(?:[\w.-]+@))([\w.-]+)(?::\d+(?=\/))?[:/](.+?)(?:\.git)?\/?$/.exec(text)
  if (!parts) return { kind: 'other', host: '', path: '' }
  const host = parts[1].toLowerCase(), path = parts[2].replace(/^\/+/, '')
  return { kind: kinds.find(([, test]) => test(host))?.[0] ?? 'other', host, path }
}

// Página de criação da revisão, com origem e destino preenchidos. Vazia quando o provedor não é conhecido.
export function createUrl(remote, { branch, base }) {
  const { kind, host, path } = hostOf(remote)
  const from = encodeURIComponent(branch), to = encodeURIComponent(base)
  if (!path || path.split('/').some(part => !part || part === '..')) return ''
  if (kind === 'github' || kind === 'github-enterprise') return `https://${host}/${path}/compare/${to}...${from}?expand=1`
  if (kind === 'gitlab') return `https://${host}/${path}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${from}&merge_request%5Btarget_branch%5D=${to}`
  if (kind === 'bitbucket') return `https://${host}/${path}/pull-requests/new?source=${from}&dest=${to}`
  if (kind === 'gitea') return `https://${host}/${path}/compare/${to}...${from}`
  if (kind === 'azure') {
    const [org, project, repo] = path.startsWith('v3/') ? path.split('/').slice(1) : path.replace('/_git/', '/').split('/')
    return org && project && repo ? `https://dev.azure.com/${org}/${project}/_git/${repo}/pullrequestcreate?sourceRef=${from}&targetRef=${to}` : ''
  }
  return ''
}

// Identity is the destination repository, never just the host or PR number.
export function pullIdentity(value) {
  let url
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  const kind = kinds.find(([, test]) => test(host))?.[0]
  const patterns = {
    github: /^\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)(?:\/|$)/,
    'github-enterprise': /^\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)(?:\/|$)/,
    gitlab: /^\/(.+)\/-\/merge_requests\/([1-9]\d*)(?:\/|$)/,
    azure: /^\/(.+\/_git\/[^/]+)\/pullrequest\/([1-9]\d*)(?:\/|$)/i,
    bitbucket: /^\/([^/]+\/[^/]+)\/pull-requests\/([1-9]\d*)(?:\/|$)/,
    gitea: /^\/([^/]+\/[^/]+)\/pulls\/([1-9]\d*)(?:\/|$)/,
  }
  const match = patterns[kind]?.exec(url.pathname)
  if (!match || !Number.isSafeInteger(Number(match[2])) || /[%\\]/.test(match[1])) return null
  return { provider: kind, instance: kind === 'azure' && host.endsWith('.visualstudio.com') ? 'dev.azure.com' : host, repository: ((kind === 'azure' && host.endsWith('.visualstudio.com') ? host.split('.')[0] + '/' : '') + match[1]).toLowerCase(), number: Number(match[2]),
    url: url.origin + match[0].replace(/\/$/, '') }
}

const remoteIdentity = remote => {
  const { kind, host, path } = hostOf(remote)
  if (kind === 'azure') {
    const parts = path.startsWith('v3/') ? path.slice(3).split('/') : null
    const repo = parts ? parts[0] + '/' + parts[1] + '/_git/' + parts[2] : (host.endsWith('.visualstudio.com') ? host.split('.')[0] + '/' : '') + path
    return { host: host.endsWith('.visualstudio.com') ? 'dev.azure.com' : host === 'ssh.dev.azure.com' ? 'dev.azure.com' : host, path: repo.toLowerCase() }
  }
  return { host, path: path.toLowerCase() }
}

export function samePull(a, b) {
  const left = typeof a === 'string' ? pullIdentity(a) : a, right = typeof b === 'string' ? pullIdentity(b) : b
  return Boolean(left && right && left.instance === right.instance && left.repository === right.repository && left.number === right.number)
}

export function reviewLink(value, remote) {
  const identity = pullIdentity(value), target = remoteIdentity(remote)
  if (!identity || identity.instance !== target.host || identity.repository !== target.path) return null
  return { url: identity.url, number: identity.number }
}

// Multiple distinct PRs require an explicit number; order cannot select a target.
export function linkedReview(references, remote, expected = {}) {
  const found = new Map()
  const walk = value => {
    if (typeof value === 'string') {
      const link = value.startsWith('https://') && reviewLink(value, remote)
      if (link && (!expected.number || expected.number === link.number) && (!expected.url || samePull(expected.url, link.url))) found.set(link.url, link)
    } else if (value && typeof value === 'object') Object.values(value).forEach(walk)
  }
  walk(references)
  return found.size === 1 ? [...found.values()][0] : null
}
