import { esc, icon } from './ui.mjs'

function option(value, label, selected) {
  return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`
}

export function branchPreparationView(job, inventory) {
  return `<form data-branch-preparation>
    <div class="lg-heading"><h2>${icon('branch')} Branches da entrega</h2></div>
    <p class="hint">Confirme a base e a branch de cada repositório antes da implementação.</p>
    ${inventory.map(row => {
      const binding = job.branchBindings?.[row.repo]
      const intent = job.branchIntents?.[row.repo]
      const pinned = binding || intent
      return `<fieldset class="lg-revision" data-branch-repo="${esc(row.repo)}"${pinned ? ' disabled' : ''}>
        <legend>${esc(row.repo)}</legend>
        <label>Base<select name="base" required>${row.bases.map(ref => option(ref, ref.replace(/^refs\/(heads|remotes)\//, ''), ref === (pinned?.baseRef || row.suggestedBase))).join('')}</select></label>
        <label>Estratégia<select name="mode">
          ${option('new', 'Nova branch', binding?.mode !== 'existing')}
          <option value="existing"${binding?.mode === 'existing' ? ' selected' : ''}${row.existing.length ? '' : ' disabled'}>Branch existente</option>
        </select></label>
        <label data-branch-new${binding?.mode === 'existing' ? ' hidden' : ''}>Nova branch<input name="newBranch" value="${esc(pinned?.branch || row.suggestedBranch)}" spellcheck="false" maxlength="201"></label>
        <label data-branch-existing${binding?.mode === 'existing' ? '' : ' hidden'}>Branch no Orca<select name="existingBranch">
          ${row.existing.map(candidate => option(candidate.branch, candidate.branch, candidate.branch === binding?.branch)).join('')}
        </select></label>
        ${binding ? `<p class="hint"><strong>Worktree preparada</strong> · ${esc(binding.branch)}</p>` :
        intent ? `<p class="hint">${intent.requestId ? 'Solicitação pendente de confirmação pelo Orca.' :
          'O Orca não confirmou a criação. A preparação aguarda reconciliação.'}</p>` : ''}
      </fieldset>`
    }).join('')}
    <div class="lg-actions"><button type="submit" class="lg-accent"${inventory.some(row => !job.branchBindings?.[row.repo] && job.branchIntents?.[row.repo] && !job.branchIntents[row.repo].requestId) ? ' disabled' : ''}>Confirmar e preparar</button></div>
  </form>`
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
