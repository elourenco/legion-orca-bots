// Acompanhamento sem provedor: o próprio Git diz se a branch entrou na base. Serve para qualquer remoto.
import { gitText } from './revisions.mjs'
import { requireState } from './store.mjs'

const hash = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/
const yes = promise => promise.then(() => true, () => false)

// `files` são os caminhos da entrega: num squash, o commit é outro, mas o conteúdo deles fica igual na base.
export async function readBranch({ workspace, branch, base, head, files }, { git = gitText } = {}) {
  const remote = async name => (await git(workspace, ['ls-remote', '--refs', 'origin', 'refs/heads/' + name], { network: true })).trim().split('\t')[0]
  const [tip, target] = [await remote(branch), await remote(base)]
  requireState(hash.test(target) && hash.test(head), 'changed')
  const known = await yes(git(workspace, ['cat-file', '-e', target + '^{commit}']))
  // Traz só os objetos da base. Nenhuma branch da pessoa muda de lugar.
  if (!known) await git(workspace, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', target], { network: true })
  const merged = await yes(git(workspace, ['merge-base', '--is-ancestor', head, target])) ||
    (files.length > 0 && files.length <= 400 && await yes(git(workspace, ['diff', '--quiet', '--no-ext-diff', head, target, '--', ...files])))
  return { via: 'git', state: merged ? 'merged' : tip ? 'open' : 'gone', integration: { ancestryOrFiles: merged, providerConfirmed: false }, head: tip || head, base: target,
    draft: false, conflict: false, unknown: false, waiting: true, checks: { total: 0, passed: 0, pending: 0, failed: [] }, threads: [] }
}
