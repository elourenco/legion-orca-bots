import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitReadEnvironment } from './immutable.mjs'
import { requireState } from './store.mjs'
import { hostOf } from './hosts.mjs'

const run = promisify(execFile)
const maxBody = 60 * 1024

// O mesmo leitor que escolheu o adaptador. Usuário na URL ou porta do SSH não mudam o repositório.
function githubRepo(value) {
  const { kind, path } = hostOf(value)
  requireState(kind === 'github' && /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(path), 'provider')
  return path
}

export async function draftPR(ctx, { git, head, files, remote }) {
  const project = await git(['symbolic-ref', '--quiet', 'refs/remotes/' + remote + '/HEAD']).catch(() => '')
  const templateRef = project.trim() || ctx.baseSha
  const candidates = (await git(['ls-tree', '-r', '-z', '--name-only', templateRef, '--', '.github', '.gitlab', '.azuredevops', '.gitea', '.forgejo', 'docs', 'PULL_REQUEST_TEMPLATE', 'pull_request_template'])).split('\0')
  const roots = (await git(['ls-tree', '-z', '--name-only', templateRef, '--', '.'])).split('\0')
  const normal = /^(?:(?:\.github|\.gitea|\.forgejo|\.azuredevops|docs)\/)?pull_request_template(?:\.(?:md|txt))?$/i
  const nested = /^(?:(?:(?:\.github|\.azuredevops|docs)\/)?pull_request_template|\.gitlab\/merge_request_templates)\/[^/]+\.(?:md|txt)$/i
  const names = [...new Set([...candidates, ...roots])].filter(path => (normal.test(path) && !candidates.some(child=>child.startsWith(path+'/'))) || nested.test(path))
    .sort((a, b) => Number(nested.test(a)) - Number(nested.test(b)) || a.localeCompare(b))
  const subject = (await git(['show', '-s', '--format=%s', head])).trim()
  const clean = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim() : ''
  const summary = [clean(ctx.summary), clean(ctx.related)].filter(Boolean).join(' ').slice(0, 4000)
  const title = (clean(ctx.title) || (head !== ctx.initialHead && clean(subject)) || 'Atualizar ' + ctx.repo).slice(0, 240)
  const correcting = /^(?:fix(?:\([^)]*\))?!?:|corrig\w+|correç\w+)/iu.test(title)
  const fallback = correcting ? 'correcao.md' : 'alteracao.md'
  const choices = names.length ? names : [fallback, correcting ? 'alteracao.md' : 'correcao.md']
  requireState(choices.length <= 16,'capacity')
  const variants = []
  for (const name of choices) {
    const template = names.length ? name : 'Legion · ' + name
    let model = names.length
      ? await git(['show', templateRef + ':' + name])
      : await readFile(new URL('../skills/legion-git-specialist/assets/' + name, import.meta.url), 'utf8')
    requireState(Buffer.byteLength(model) <= maxBody && !model.includes('\uFFFD'), 'capacity')
    const knownSummary = /^#{1,6}[ \t]+(?:resumo|contexto|summary|context|overview|description|descrição)\s*$/im
    const escape = value => value.replace(/[\\`*_[\]<>]/g, '\\$&')
    const data = { resumo: escape(summary), mudancas: files.map(f => '- ' + escape(f.path)).join('\n'),
      validacao: clean(ctx.validation), impacto: '', causa: '' }
    if (names.length && !model.includes('{{resumo}}')) {
      const match = knownSummary.exec(model)
      if (match) model = model.slice(0, match.index) + match[0].trimEnd() + '\n{{resumo}}\n\n' + model.slice(match.index + match[0].length).trimStart()
      else model = '## Resumo\n{{resumo}}\n\n' + model
    }
    model = model.replace(/{{(\w+)}}/g, (all, key) => data[key] ?? all)
    if (!names.length) model = model.split(/(?=^## )/m).filter((section, i) => i === 0 || section.trim().includes('\n')).join('').trim()

    variants.push({template,body:model,summary})
  }
  return {title,...variants[0],draft:true,variants}
}

export function validatePR(pr) {
  requireState(pr && typeof pr.title === 'string' && pr.title.trim() === pr.title &&
    pr.title.length > 0 && pr.title.length <= 240 && !/[\r\n\0]/.test(pr.title) &&
    typeof pr.body === 'string' && pr.body.trim() && !pr.body.includes('\0') &&
    Buffer.byteLength(pr.body) <= maxBody && typeof pr.draft === 'boolean', 'context')
}

export async function gh(workspace, args) {
  const env = { ...gitReadEnvironment(), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' }
  return (await run('gh', args, { cwd: workspace, env, timeout: 40000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim()
}

export async function openGitHubPR(ctx, pr, binding, check) {
  validatePR(pr)
  const repo = githubRepo(binding.push)
  async function find() {
    const list = JSON.parse(await gh(ctx.workspace, [
      'api', '--hostname', 'github.com', '--method', 'GET', 'repos/' + repo + '/pulls',
      '-f', 'state=all', '-f', 'per_page=100', '-f', 'head=' + repo.split('/')[0] + ':' + ctx.branch, '-f', 'base=' + ctx.base,
    ]))
    requireState(Array.isArray(list) && list.length < 100, 'publication-conflict')
    const matching = list.filter(row => row.state === 'open' || row.head?.sha === ctx.head)
    requireState(matching.length <= 1, 'publication-conflict')
    if (!matching.length) return null
    const row = matching[0]
    requireState(row.head?.repo?.full_name?.toLowerCase() === repo.toLowerCase() &&
      row.base?.repo?.full_name?.toLowerCase() === repo.toLowerCase() &&
      row.head.sha === ctx.head && row.base.ref === ctx.base && row.head.ref === ctx.branch &&
      row.title === pr.title && (row.body ?? '') === pr.body && row.draft === pr.draft &&
      Number.isSafeInteger(row.number) && row.number > 0 &&
      row.html_url === 'https://github.com/' + row.base.repo.full_name + '/pull/' + row.number, 'publication-conflict')
    return { url: row.html_url, number: row.number, head: ctx.head }
  }
  const existing = await find()
  if (existing) return existing
  // No PR exists for this branch, so an earlier failed attempt can be retried.
  await check()
  const temporary = await mkdtemp(join(tmpdir(), 'legion-pr-'))
  try {
    const file = join(temporary, 'body.md')
    await writeFile(file, pr.body, { flag: 'wx', mode: 0o600 })
    ctx.beforeCreate?.()
    let failure
    await gh(ctx.workspace, ['pr', 'create', '--repo=github.com/' + repo, '--base=' + ctx.base,
      '--head=' + ctx.branch, '--title=' + pr.title, '--body-file=' + file, ...(pr.draft ? ['--draft'] : [])])
      .catch(error => { failure = error })
    const result = await find()
    if (!result) throw new Error(failure ? 'publication-pr-failed' : 'publication-uncertain', { cause: failure })
    return result
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
