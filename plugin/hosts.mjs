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

const patterns = [/\/pull\/(\d+)/, /\/-\/merge_requests\/(\d+)/, /\/pullrequest\/(\d+)/i, /\/pull-requests\/(\d+)/, /\/pulls\/(\d+)/]
// Endereço de uma revisão, em qualquer provedor conhecido. Só https e do mesmo host do remoto.
export function reviewLink(value, remote) {
  let url
  try { url = new URL(value) } catch { return null }
  const { host, kind } = hostOf(remote)
  const same = url.hostname === host || (kind === 'azure' && (url.hostname === 'dev.azure.com' || url.hostname.endsWith('.visualstudio.com')))
  const match = patterns.map(pattern => pattern.exec(url.pathname)).find(Boolean)
  if (url.protocol !== 'https:' || url.username || url.password || !same || !match) return null
  return { url: url.origin + url.pathname.slice(0, match.index + match[0].length), number: Number(match[1]) }
}

// O Orca guarda as revisões vinculadas a cada worktree, seja quem for que as criou.
export function linkedReview(references, remote) {
  const found = []
  const walk = value => {
    if (typeof value === 'string') { const link = value.startsWith('https://') && reviewLink(value, remote); if (link) found.push(link) }
    else if (value && typeof value === 'object') Object.values(value).forEach(walk)
  }
  walk(references)
  return found.at(-1) ?? null
}
