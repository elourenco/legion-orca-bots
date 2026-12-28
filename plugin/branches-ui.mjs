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

function branchFields(job, inventory) {
  return inventory.map(row => {
      const binding = job.branchBindings?.[row.repo]
      const intent = job.branchIntents?.[row.repo]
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
        <label data-branch-new${binding?.mode === 'existing' ? ' hidden' : ''}>${esc(t('Nova branch'))}<input name="newBranch" value="${esc(pinned?.branch || row.suggestedBranch)}" spellcheck="false" maxlength="201"></label>
        <label data-branch-existing${binding?.mode === 'existing' ? '' : ' hidden'}>${esc(t('Branch no Orca'))}<select name="existingBranch">
          ${row.existing.map(candidate => option(candidate.branch, candidate.branch, candidate.branch === binding?.branch)).join('')}
        </select></label>
        ${binding ? `<p class="hint"><strong>${esc(t('Worktree preparada'))}</strong> · ${esc(binding.branch)}</p>` :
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
