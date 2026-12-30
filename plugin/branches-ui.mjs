import { esc, icon } from './ui.mjs'
import { t } from './i18n.mjs'

function option(value, label, selected) {
  return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`
}

export function branchPreparationView(job, inventory) {
  return `<form data-branch-preparation>
    <div class="lg-heading"><h2>${icon('branch')} ${esc(t('Branches da entrega'))}</h2></div>
    <p class="hint">${esc(t('Confirme a base e a branch de cada repositório antes da implementação.'))}</p>
    ${branchFields(job, inventory)}
    <div class="lg-actions"><button type="submit" class="lg-accent">${esc(t('Confirmar e preparar'))}</button></div>
  </form>`
}

// No diálogo do plano, a branch sugerida já vem pronta. Os campos aparecem só para quem quer mudar.
export function branchPlanView(job, inventory) {
  if (!inventory?.length || inventory.some(row => !row.suggestedBase || !row.suggestedBranch)) return ''
  const short = ref => ref.replace(/^refs\/(?:heads|remotes\/origin)\//, '')
  return `<details class="lg-branch-plan"><summary>${icon('branch')}<span>${inventory.map(row => `<span><b>${esc(row.repo)}</b><code>${esc(row.suggestedBranch)}</code><small>${esc(t('a partir de {base}', { base: short(row.suggestedBase) }))}</small></span>`).join('')}</span><em>${esc(t('Mudar'))}</em></summary>
    ${branchFields(job, inventory)}</details>`
}

// Sem base sugerida, o Legion diz por quê e espera a escolha: nunca pega a primeira branch da lista.
const baseHint = row => row.baseSource === 'missing'
  ? t('A referência {base} não existe neste repositório. Escolha a base.', { base: row.requestedBase })
  : t('Este repositório não declara uma branch padrão. Escolha a base.')

// O que o Orca tem configurado para o repositório e o que a equipe decidiu diferente: aparece antes de criar.
function orcaHints(row) {
  const lines = []
  if (row.baseSource === 'orca') lines.push(t('Base definida para este repositório no Orca.'))
  for (const item of row.divergences ?? []) {
    lines.push(item.kind === 'base' ? t('O Orca usa {base} como base deste repositório.', { base: item.orca })
      : t('O Orca roda o setup deste repositório por padrão. A equipe está configurada para pular.'))
  }
  if (row.after?.length) lines.push(t('A escrita neste projeto espera: {projetos}.', { projetos: row.after.join(', ') }))
  if (row.setupRuns === true) lines.push(t('O setup do projeto roda na worktree nova antes da implementação.'))
  if (row.setupRuns === null) lines.push(t('Não foi possível ler a política de setup deste repositório no Orca.'))
  return lines.map(line => `<p class="hint">${esc(line)}</p>`).join('')
}

const setupNote = note => note.setup === 'changed'
  ? t('O setup do projeto deixou arquivos na worktree: {files}. Limpe a worktree ou ajuste o script e confirme de novo.', { files: note.detail || '?' })
  : note.setup === 'unread' ? t('Não foi possível ler a política de setup deste repositório no Orca.')
    : t('O setup do projeto falhou.') + (note.detail ? ' ' + note.detail : '')

function branchFields(job, inventory) {
  return inventory.map(row => {
      const binding = job.branchBindings?.[row.repo] ?? (row.pinnedPull ? { mode: row.pullMode, branch: row.suggestedBranch, baseRef: row.suggestedBase } : null)
      const intent = job.branchIntents?.[row.repo]
      const note = job.branchNotes?.[row.repo]
      const pinned = binding || intent
      const chosen = pinned?.baseRef || row.suggestedBase
      return `<fieldset class="lg-revision" data-branch-repo="${esc(row.repo)}"${pinned ? ' disabled' : ''}>
        <legend>${esc(row.repo)}</legend>
        <label>${esc(t('Base'))}<select name="base" required>${chosen ? '' : `<option value="" disabled selected>${esc(t('Escolha a base'))}</option>`}${row.bases.map(ref => option(ref, ref.replace(/^refs\/(heads|remotes)\//, ''), ref === chosen)).join('')}</select></label>
        ${chosen ? '' : `<p class="hint">${esc(baseHint(row))}</p>`}
        <label>${esc(t('Estratégia'))}<select name="mode">
          ${option('new', t('Nova branch'), binding?.mode !== 'existing')}
          <option value="existing"${binding?.mode === 'existing' ? ' selected' : ''}${row.existing.length ? '' : ' disabled'}>${esc(t('Branch existente'))}</option>
        </select></label>
        <label data-branch-new${binding?.mode === 'existing' ? ' hidden' : ''}>${esc(t('Nova branch'))}<input name="newBranch" value="${esc(binding?.requested || pinned?.branch || row.suggestedBranch)}" spellcheck="false" maxlength="201">
          ${row.naming === 'orca' && !binding ? `<small class="hint">${esc(t('O Orca aplica o prefixo configurado nele ao criar a branch.'))}</small>` : ''}</label>
        <label data-branch-existing${binding?.mode === 'existing' ? '' : ' hidden'}>${esc(t('Branch no Orca'))}<select name="existingBranch">
          ${row.existing.map(candidate => option(candidate.branch, candidate.branch, candidate.branch === binding?.branch)).join('')}
        </select></label>
        ${pinned ? '' : orcaHints(row)}
        ${note ? `<p class="warning">${esc(setupNote(note))}</p>` : ''}
        ${binding ? `<p class="hint"><strong>${esc(binding.setup === 'pending' ? t('Worktree criada, setup pendente') : t('Worktree preparada'))}</strong> · ${esc(binding.branch)}<br><small>${esc(binding.workspace)}</small></p>` :
        intent ? `<p class="hint">${esc(intent.requestId ? t('Solicitação pendente de confirmação pelo Orca.') :
          t('O Orca não confirmou a criação. Confirmar de novo cria a branch se ela ainda não existir.'))}</p>` : ''}
      </fieldset>`
    }).join('')
}

export function updateBranchMode(select) {
  if (select.name !== 'mode') return
  const fieldset = select.closest('[data-branch-repo]')
  if (!fieldset) return
  fieldset.querySelector('[data-branch-new]').hidden = select.value !== 'new'
  fieldset.querySelector('[data-branch-existing]').hidden = select.value !== 'existing'
}

export function readBranchPreparation(form) {
  return [...form.querySelectorAll('[data-branch-repo]')].map(row => {
    const value = name => row.querySelector(`[name="${name}"]`).value
    const mode = value('mode')
    return {
      repo: row.dataset.branchRepo,
      mode,
      base: value('base'),
      branch: value(mode === 'new' ? 'newBranch' : 'existingBranch').trim(),
    }
  })
}
