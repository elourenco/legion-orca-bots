// Regras da revisão humana, iguais no painel, na aba e no worker.
export const fileKey = (repo, path) => JSON.stringify([repo, path])
export const reviewFiles = publication => publication.repos.flatMap(target => target.files.map(file => ({
  ...file, repo: target.repo, key: fileKey(target.repo, file.path),
})))

export function publicationReady(publication) {
  if (publication?.phase !== 'review') return false
  const witnessed = new Set(publication.seen.map(item => fileKey(item.repo, item.path)))
  const files = reviewFiles(publication)
  return files.length > 0 && files.every(file => witnessed.has(file.key))
}

// Aprovar não fecha a porta: até existir um PR, a pessoa ainda comenta, pede ajustes ou edita os arquivos.
export function reviewOpen(publication) {
  return ['review', 'commit', 'push', 'pr'].includes(publication?.phase) &&
    !publication.repos.some(target => target.receipt || (publication.phase === 'pr' && target.pendingIntent))
}

// Lê o diff por bloco: dentro dele, o primeiro caractere é sempre a marca da linha.
export function parseDiff(diff) {
  const rows = []
  let kind = 'M', inside = false, before = 0, after = 0, added = 0, removed = 0
  for (const text of String(diff ?? '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@ ?(.*)/.exec(text)
    if (hunk) {
      inside = true
      before = Number(hunk[1])
      after = Number(hunk[2])
      rows.push({ text, tone: 'hunk', mark: '', line: 0, old: 0, from: after, to: after + Math.max(Number(hunk[3] ?? 1), 1) - 1, scope: hunk[4] })
    } else if (!inside) {
      if (text.startsWith('new file mode ')) kind = 'A'
      if (text.startsWith('deleted file mode ')) kind = 'D'
    } else if (text.startsWith('+')) {
      added++
      rows.push({ text: text.slice(1), tone: 'add', mark: '+', line: after++, old: 0 })
    } else if (text.startsWith('-')) {
      removed++
      rows.push({ text: text.slice(1), tone: 'del', mark: '−', line: 0, old: before++ })
    } else if (text.startsWith(' ')) {
      rows.push({ text: text.slice(1), tone: '', mark: '', line: after++, old: before++ })
    }
  }
  return { kind, rows, added, removed }
}
