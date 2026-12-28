// Diagnóstico único da equipe. Junta as conferências que viviam espalhadas (rotas, perfis, modelos, MCPs, Git,
// Orca e banco) e devolve cada achado com severidade, evidência, impacto e, quando existe, a correção com a prévia
// do que muda. Nada é alterado aqui: a correção é um patch que passa pela validação de qualquer edição da equipe,
// e desfazer é restaurar a revisão anterior no histórico.
import { cycleOf } from './projects.mjs'
import { mark } from './i18n.mjs'
import { conditionFields, typeRoles, validateRoute } from './routes.mjs'
import { fitProfiles, profileGap } from './environment.mjs'
import { routeLimits } from './capacity.mjs'
import { compactSettings, setting } from './team-options.mjs'

const rank = { error: 0, warning: 1, info: 2 }
const verifiers = new Set(['qa-engineer', 'reviewer', 'product-designer'])
const roleOf = profile => profile?.role ?? profile?.chave ?? profile?.id
const nameOf = profile => profile?.nome || profile?.id
const labelOf = node => node.label || node.id
const conditionOf = node => Object.keys(conditionFields).find(key => node.when?.[key] === true)
const yes = [mark('sim')], no = [mark('não')]

// Correções são dados: o painel mostra `changes` como prévia e envia `patch` pelo mesmo caminho de salvar a equipe.
const withProfile = (domain, id, change) => ({ profiles: domain.profiles.map(profile => profile.id === id ? change(profile) : profile) })
export const withSettings = (domain, change) => ({ settings: compactSettings({ ...domain.settings, ...change }) })
const withNode = (domain, routeId, nodeId, change) => ({
  routes: domain.routes.map(route => route.id !== routeId ? route
    : { ...route, nodes: route.nodes.map(node => node.id === nodeId ? { ...node, ...change } : node) }),
})

export function collector(domain) {
  const accepted = new Set(setting(domain, 'accepted'))
  const found = []
  const add = (id, severity, area, title, { evidence = [], impact = null, fixes = [], acceptable = false } = {}) => {
    const kept = acceptable && accepted.has(id)
    // Aceitar um achado é uma decisão registrada na equipe: ele continua visível, sem cobrar de novo.
    if (acceptable && !kept) {
      fixes = [...fixes, {
        id: 'accept', label: [mark('Manter como está')],
        changes: [{ what: [mark('Achado aceito pela equipe')], from: no, to: yes }],
        patch: withSettings(domain, { accepted: [...accepted, id] }),
      }]
    }
    found.push({ id, severity: kept ? 'info' : severity, area, title, evidence, impact, fixes: kept ? [] : fixes, ...(kept ? { accepted: true } : {}) })
  }
  return { found, add }
}

// O que dá para dizer só olhando a equipe: rotas, perfis e opções. `machine` acrescenta agentes e modelos instalados.
export function teamFindings(domain, { machine = null } = {}) {
  const { found, add } = collector(domain)
  const profiles = new Map(domain.profiles.map(profile => [profile.id, profile]))
  const writer = domain.profiles.find(profile => roleOf(profile) === 'developer' && profile.enabled &&
    profile.permissions?.write && profile.permissions.paths?.length)
  const grant = profile => writer && writer.id !== profile.id ? [{
    id: 'grant',
    label: [mark('Conceder escrita a {perfil} nos caminhos de {origem}'), { perfil: nameOf(profile), origem: nameOf(writer) }],
    changes: [{ what: [mark('Escrita de {perfil}'), { perfil: nameOf(profile) }], from: no, to: writer.permissions.paths.join(', ') }],
    patch: withProfile(domain, profile.id, current => ({
      ...current, tools: [...new Set([...(current.tools ?? []), 'write'])],
      permissions: { ...current.permissions, write: true, paths: [...writer.permissions.paths] },
    })),
  }] : []
  const enable = profile => profile ? [{
    id: 'enable', label: [mark('Ativar o perfil {perfil}'), { perfil: nameOf(profile) }],
    changes: [{ what: [mark('Perfil {perfil} ativo'), { perfil: nameOf(profile) }], from: no, to: yes }],
    patch: withProfile(domain, profile.id, current => ({ ...current, enabled: true })),
  }] : []
  const reassign = (route, node, needsWrite, role) => domain.profiles
    .filter(other => other.enabled && other.id !== node.profileId && roleOf(other) === role && (!needsWrite || other.permissions?.write))
    .map(other => ({
      id: 'reassign:' + other.id,
      label: [mark('Passar a etapa para {perfil}'), { perfil: nameOf(other) }],
      changes: [{ what: [mark('Responsável por {etapa} em {rota}'), { etapa: labelOf(node), rota: route.name || route.id }], from: node.profileId, to: other.id }],
      patch: withNode(domain, route.id, node.id, { profileId: other.id }),
    }))

  // Uma condição da rota vale para todos os níveis: o achado é um só, com as rotas como evidência.
  const optional = new Map()
  const grouped = (kind, profile, node, condition, route) => {
    const key = kind + ':' + node.profileId + ':' + condition
    if (!optional.has(key)) optional.set(key, { kind, profile, node, condition, routes: [] })
    optional.get(key).routes.push(route.name || route.id)
  }
  for (const route of domain.routes) {
    const where = { rota: route.name || route.id }
    const shape = validateRoute(route, { profiles: domain.profiles, allowInactive: true })
    if (!shape.valid) {
      add('route.invalid:' + route.id, 'error', 'routes', [mark('A rota {rota} não pode ser usada'), where], {
        evidence: shape.issues, impact: [mark('Demandas desse nível são recusadas até a rota ser corrigida.')],
      })
      continue
    }
    for (const node of route.nodes) {
      if (!node.profileId) continue
      const profile = profiles.get(node.profileId)
      const condition = conditionOf(node)
      const at = { ...where, etapa: labelOf(node), perfil: nameOf(profile) ?? node.profileId }
      const key = route.id + ':' + node.id
      if (!profile?.enabled) {
        if (condition) {
          grouped('optional', profile, node, condition, route)
          continue
        }
        add('route.profile:' + key, 'error', 'routes', [mark('A rota {rota} trava em {etapa}: {perfil} está fora da equipe'), at], {
          impact: [mark('Toda demanda nessa rota é recusada antes de começar.')],
          fixes: [...enable(profile), ...reassign(route, node, node.access === 'write', profile ? roleOf(profile) : typeRoles[node.type])],
        })
        continue
      }
      if (node.access !== 'write' || profile.permissions?.write === true) continue
      if (condition) grouped('handover', profile, node, condition, route)
      else {
        add('route.write:' + key, 'error', 'permissions', [mark('{etapa} escreve e {perfil} não tem escrita autorizada'), at], {
          evidence: [[mark('Rota {rota}'), where]], impact: [mark('A rota é recusada ao montar a entrega.')],
          fixes: [...grant(profile), ...reassign(route, node, true, roleOf(profile))],
        })
      }
    }
  }
  for (const [key, { kind, profile, node, condition, routes }] of optional) {
    const at = { etapa: labelOf(node), perfil: nameOf(profile) ?? node.profileId }
    const evidence = [[conditionFields[condition]], [mark('Rotas: {rotas}'), { rotas: routes.join(', ') }]]
    if (kind === 'optional') {
      add('route.' + key, 'warning', 'routes', [mark('{etapa} depende de {perfil}, que está fora da equipe'), at], {
        evidence, impact: [mark('Demandas com essa condição seguem sem a etapa.')], fixes: enable(profile), acceptable: true,
      })
    } else {
      // Era a redistribuição calada: sem escrita no perfil, o trabalho passava a quem implementa sem ninguém escolher.
      add('route.' + key, 'warning', 'permissions', [mark('{etapa} pede escrita e {perfil} não tem'), at], {
        evidence, impact: [mark('O Legion passa esse trabalho a quem implementa.')], fixes: grant(profile), acceptable: true,
      })
    }
  }
  routeLimits.forEach((_, level) => {
    if (domain.routes.some(route => route.level === level)) return
    add('route.level:' + level, 'error', 'routes', [mark('Não há rota para demandas de nível {nivel}'), { nivel: level }], {
      impact: [mark('Demandas classificadas nesse nível são recusadas.')],
    })
  })

  for (const profile of domain.profiles.filter(item => item.enabled)) {
    const who = { perfil: nameOf(profile) }
    const access = profile.permissions ?? {}
    if (access.write && !access.paths?.length) {
      add('profile.paths:' + profile.id, 'error', 'permissions', [mark('{perfil} pode escrever, mas não tem caminhos autorizados'), who], {
        impact: [mark('As etapas desse perfil falham antes de iniciar.')], fixes: grant(profile),
      })
    }
    if (profile.tools?.includes('write') && !access.write) {
      add('profile.tools:' + profile.id, 'error', 'permissions', [mark('{perfil} pede a ferramenta de escrita sem ter escrita autorizada'), who], {
        impact: [mark('As etapas desse perfil falham antes de iniciar.')],
        fixes: [{
          id: 'drop-write', label: [mark('Retirar a ferramenta de escrita de {perfil}'), who],
          changes: [{ what: [mark('Ferramentas de {perfil}'), who], from: profile.tools.join(', '), to: profile.tools.filter(name => name !== 'write').join(', ') }],
          patch: withProfile(domain, profile.id, current => ({ ...current, tools: current.tools.filter(name => name !== 'write') })),
        }],
      })
    }
    if (verifiers.has(roleOf(profile)) && access.write && access.paths?.includes('.')) {
      add('profile.broad:' + profile.id, 'warning', 'security', [mark('{perfil} dá parecer e pode escrever no repositório inteiro'), who], {
        evidence: [access.paths.join(', ')], impact: [mark('Quem avalia consegue alterar o que está avaliando.')], acceptable: true,
      })
    }
  }
  const [qa, reviewer] = ['qa-engineer', 'reviewer'].map(role => domain.profiles.find(profile => profile.enabled && roleOf(profile) === role))
  if (qa && reviewer && qa.modelo && qa.agente === reviewer.agente && qa.modelo === reviewer.modelo) {
    add('model.verifiers', 'warning', 'models', [mark('{qa} e {revisor} usam o mesmo modelo'), { qa: nameOf(qa), revisor: nameOf(reviewer) }], {
      evidence: [qa.agente + ' · ' + qa.modelo], impact: [mark('Dois pareceres do mesmo modelo tendem a errar juntos.')], acceptable: true,
    })
  }

  if (machine && !machine.agents) {
    add('machine.agents', 'warning', 'models', [mark('O Orca não informou os agentes instalados')], {
      impact: [mark('Agentes e modelos da equipe não foram conferidos.')],
    })
  } else if (machine) {
    const fitted = fitProfiles(domain.profiles, machine)
    const unread = new Set()
    for (const profile of domain.profiles.filter(item => item.enabled)) {
      const who = { perfil: nameOf(profile) }
      const gap = profileGap(profile, machine)
      if (!gap) {
        if (machine.unread?.includes(profile.agente)) unread.add(profile.agente)
        continue
      }
      const next = fitted.adjusted.some(row => row.id === profile.id) && fitted.profiles.find(item => item.id === profile.id)
      const shown = item => item.agente + (item.modelo ? ' · ' + item.modelo : '')
      add('model.' + gap + ':' + profile.id, 'error', 'models',
        gap === 'agent' ? [mark('O agente de {perfil} não está instalado neste computador'), who] : [mark('O modelo de {perfil} não é mais oferecido pelo Orca'), who], {
          evidence: [shown(profile)], impact: [mark('As etapas desse perfil falham ao iniciar a sessão.')],
          fixes: next ? [{
            id: 'fit', label: [mark('Usar {destino}'), { destino: shown(next) }],
            changes: [{ what: [mark('Agente e modelo de {perfil}'), who], from: shown(profile), to: shown(next) }],
            patch: withProfile(domain, profile.id, current => ({ ...current, agente: next.agente, modelo: next.modelo, esforco: next.esforco })),
          }] : [],
        })
    }
    for (const agent of unread) {
      add('model.unread:' + agent, 'warning', 'models', [mark('O Orca não listou os modelos de {agente}'), { agente: agent }], {
        impact: [mark('Os modelos dos perfis desse agente não foram conferidos.')],
      })
    }
  }

  if (domain.settings.strategy === 'existing') {
    add('git.shared', 'warning', 'git', [mark('A equipe pode escrever no checkout que você usa')], {
      impact: [mark('O trabalho dos agentes se mistura com alterações suas ainda não commitadas.')], acceptable: true,
      fixes: [{
        id: 'isolate', label: [mark('Usar worktree isolada')],
        changes: [{ what: [mark('Estratégia de escrita')], from: [mark('Permitir o checkout existente')], to: [mark('Worktree isolada')] }],
        patch: withSettings(domain, { strategy: 'isolated' }),
      }],
    })
  }
  if (!domain.settings.tokenLimit) {
    add('budget.none', 'info', 'tokens', [mark('A equipe não tem limite de consumo por entrega')], {
      impact: [mark('Uma entrega em repetição só para pelo número de tentativas.')],
    })
  }
  // O Legion só sabe ler o consumo de dois agentes. Para os outros, o limite conta apenas o texto enviado.
  const blind = domain.profiles.filter(profile => profile.enabled && profile.id !== 'orchestrator' && !/^(claude|codex)/i.test(profile.agente ?? ''))
  if (blind.length) {
    add('tokens.unmeasured', 'info', 'tokens', [mark('O consumo de parte da equipe não é medido')], {
      evidence: blind.map(profile => nameOf(profile) + ' · ' + profile.agente),
      impact: [mark('Os limites contam só o tamanho do briefing desses perfis. O gasto real da sessão fica de fora.')],
    })
  }
  return found
}

// Projetos da equipe diante do Git e do Orca. `rows` vem de repositoryFacts, um por projeto.
export function repositoryFindings(domain, rows) {
  const { found, add } = collector(domain)
  let prefix = false
  for (const row of rows) {
    const where = { repo: row.alias }
    if (!row.readable) {
      add('git.unreadable:' + row.alias, 'error', 'git', [mark('Não foi possível ler o projeto {repo}'), where], {
        evidence: [row.root], impact: [mark('Nenhuma worktree pode ser criada para ele.')],
      })
      continue
    }
    if (!row.orcaRepo) {
      add('orca.repo:' + row.alias, 'warning', 'orca', [mark('O Orca não respondeu sobre o projeto {repo}'), where], {
        evidence: [row.root], impact: [mark('Base e política de setup do repositório não foram conferidas. Confira se o projeto está cadastrado no Orca.')],
      })
    }
    if (row.hasOrigin === false) {
      add('git.origin:' + row.alias, 'warning', 'git', [mark('O projeto {repo} não tem o remoto origin'), where], {
        impact: [mark('A entrega termina na branch local: o PR não pode ser aberto.')],
      })
    }
    if (row.orcaBase && row.baseSource !== 'orca') {
      add('orca.base:' + row.alias, 'warning', 'orca', [mark('A base {base} fixada no Orca não existe mais em {repo}'), { ...where, base: row.orcaBase }], {
        impact: [mark('O Legion volta a sugerir a branch padrão do remoto. Atualize a base do repositório no Orca.')],
      })
    } else if (!row.suggestedBase) {
      add('git.base:' + row.alias, 'info', 'git', [mark('{repo} não declara uma branch padrão'), where], {
        impact: [mark('A base é perguntada em cada entrega.')],
      })
    }
    const hooks = row.orcaRepo?.hookSettings
    if (setting(domain, 'setup') === 'skip' && hooks?.setupRunPolicy === 'run-by-default' && String(hooks.scripts?.setup || '').trim()) {
      add('orca.setup:' + row.alias, 'warning', 'orca', [mark('O Orca roda o setup de {repo} por padrão e a equipe pula'), where], {
        impact: [mark('A worktree da entrega nasce sem dependências: os agentes gastam sessão instalando ou os testes falham.')],
        acceptable: true,
        fixes: [{
          id: 'inherit', label: [mark('Seguir a política do repositório no Orca')],
          changes: [{ what: [mark('Setup do projeto na worktree nova')], from: [mark('Pular')], to: [mark('Seguir a política do repositório no Orca')] }],
          patch: withSettings(domain, { setup: 'inherit' }),
        }],
      })
    }
    const user = row.orcaRepo?.gitUsername
    if (!prefix && setting(domain, 'branchNaming') === 'legion' && user && domain.settings.prefix !== user + '/') {
      prefix = true
      add('orca.prefix', 'info', 'orca', [mark('As branches da equipe usam o prefixo {prefixo}, definido no Legion'), { prefixo: domain.settings.prefix }], {
        evidence: [[mark('Usuário Git no Orca: {usuario}'), { usuario: user }]],
        impact: [mark('As branches das entregas não seguem o padrão das que você cria pelo Orca.')],
        fixes: [{
          id: 'follow', label: [mark('Deixar o Orca dar o nome às branches')],
          changes: [{ what: [mark('Nome das branches novas')], from: [mark('Prefixo da equipe')], to: [mark('Prefixo configurado no Orca')] }],
          patch: withSettings(domain, { branchNaming: 'orca' }),
        }],
      })
    }
  }
  return found
}

// Integrações e contexto de cada perfil, lidos pelo mesmo caminho do despacho. `checks` é [{ profile, repo, diagnosis }].
export function profileFindings(domain, checks) {
  const { found, add } = collector(domain)
  const strict = setting(domain, 'strictIntegrations')
  for (const { profile, repo, diagnosis } of checks) {
    const who = { perfil: nameOf(profile), repo }
    if (!diagnosis.ready && diagnosis.issues?.length) {
      add('profile.start:' + profile.id + ':' + repo, 'error', 'permissions', [mark('{perfil} não consegue iniciar em {repo}'), who], {
        evidence: diagnosis.issues, impact: [mark('As etapas desse perfil falham antes de iniciar.')],
      })
    }
    const missing = diagnosis.evidence?.integrations?.issues ?? []
    if (!missing.length) continue
    const names = [...new Set(missing.map(issue => issue.split(' · ')[0]))]
    add('mcp.missing:' + profile.id + ':' + repo, strict ? 'error' : 'warning', 'integrations', [mark('{perfil} tem MCP vinculado que não está disponível em {repo}'), who], {
      evidence: missing,
      impact: strict ? [mark('As etapas desse perfil não iniciam enquanto a integração faltar.')]
        : [mark('A etapa inicia sem a integração e descobre a falta no meio da sessão.')],
      acceptable: !strict,
      fixes: [
        ...(strict ? [] : [{
          id: 'strict', label: [mark('Não iniciar etapas enquanto faltar um MCP vinculado')],
          changes: [{ what: [mark('Bloqueio por MCP indisponível')], from: no, to: yes }],
          patch: withSettings(domain, { strictIntegrations: true }),
        }]),
        {
          id: 'unbind', label: [mark('Retirar {nomes} de {perfil}'), { ...who, nomes: names.join(', ') }],
          changes: [{ what: [mark('MCPs de {perfil}'), who], from: profile.mcp.join(', '), to: profile.mcp.filter(name => !names.includes(name)).join(', ') || '—' }],
          patch: withProfile(domain, profile.id, current => {
            const bindings = (current.mcpBindings ?? []).filter(binding => !names.includes(binding.name))
            const next = { ...current, mcp: current.mcp.filter(name => !names.includes(name)) }
            if (bindings.length) next.mcpBindings = bindings
            else delete next.mcpBindings
            if (names.includes('GitHub')) Object.assign(next, { github_leitura: false, github_toolsets: '' })
            return next
          }),
        },
      ],
    })
  }
  return found
}

// Dependências entre projetos que não fecham mais com a equipe: projeto que saiu, ou um ciclo que chegou por outro caminho.
export function projectFindings(domain) {
  const { found, add } = collector(domain)
  const graph = setting(domain, 'projectDependencies')
  const known = new Set(domain.repos ?? [])
  const stale = Object.entries(graph).flatMap(([project, needs]) => [project, ...needs]).filter(name => !known.has(name))
  if (stale.length) {
    const names = [...new Set(stale)]
    const next = Object.fromEntries(Object.entries(graph).filter(([project]) => known.has(project))
      .map(([project, needs]) => [project, needs.filter(name => known.has(name))]).filter(([, needs]) => needs.length))
    add('projects.unknown', 'warning', 'git', [mark('As dependências entre projetos citam quem não está na equipe: {nomes}'), { nomes: names.join(', ') }], {
      impact: [mark('A ordem declarada é ignorada para esses projetos, e a entrega segue como se fossem independentes.')],
      fixes: [{
        id: 'prune', label: [mark('Retirar os projetos ausentes das dependências')],
        changes: [{ what: [mark('Dependências entre projetos')], from: describeGraph(graph), to: describeGraph(next) }],
        patch: withSettings(domain, { projectDependencies: next }),
      }],
    })
  }
  const cycle = cycleOf(graph)
  if (cycle) {
    add('projects.cycle', 'error', 'git', [mark('As dependências entre projetos formam um ciclo')], {
      evidence: [cycle.join(' → ')],
      impact: [mark('Nenhum desses projetos pode começar: cada um espera o outro. Entregas com eles ficam travadas na primeira escrita.')],
    })
  }
  return found
}
const describeGraph = graph => Object.entries(graph).map(([project, needs]) => project + ' ← ' + needs.join(', ')).join('; ') || '—'

// Escolhas de modelo que não fazem o que parecem: troca automática sem alternativa, rota simples apontando para
// um modelo que saiu do perfil, esforço que o Orca ignora por falta de modelo.
export function modelFindings(domain) {
  const { found, add } = collector(domain)
  const active = domain.profiles.filter(profile => profile.enabled && profile.id !== 'orchestrator')
  const auto = setting(domain, 'modelRetry') === 'auto', light = setting(domain, 'lightLevel') >= 0
  if ((auto || light) && domain.settings.modelFallback !== 'ask') {
    add('models.blocked', 'warning', 'models', [mark('A troca de modelo está configurada, mas a equipe bloqueia alternativas')], {
      evidence: [auto && [mark('Troca automática quando o modelo falha')], light && [mark('Modelo mais leve nas rotas simples')]].filter(Boolean),
      impact: [mark('Nada disso acontece enquanto “Quando o provedor falhar” estiver em bloquear: as etapas seguem só com o modelo principal.')],
      fixes: [{
        id: 'allow', label: [mark('Permitir as alternativas autorizadas')],
        changes: [{ what: [mark('Quando o provedor falhar')], from: 'never', to: 'ask' }],
        patch: { settings: { ...domain.settings, modelFallback: 'ask' } },
      }],
    })
  }
  if (auto) {
    const bare = active.filter(profile => !profile.alternativas?.length)
    if (bare.length) {
      add('models.noAlternative', 'info', 'models', [mark('Perfis sem alternativa para a troca automática: {perfis}'), { perfis: bare.map(nameOf).join(', ') }], {
        impact: [mark('Quando o modelo desses perfis ficar indisponível ou sem cota, a etapa para e espera a pessoa.')], acceptable: true,
      })
    }
  }
  if (light) {
    const chosen = setting(domain, 'lightModels')
    const stale = Object.entries(chosen).filter(([id, item]) => !domain.profiles.find(profile => profile.id === id)?.alternativas
      ?.some(row => row.agente === item.agente && row.modelo === item.modelo && row.esforco === item.esforco))
    if (stale.length) {
      const next = Object.fromEntries(Object.entries(chosen).filter(([id]) => !stale.some(([gone]) => gone === id)))
      add('models.lightStale', 'warning', 'models', [mark('O modelo das rotas simples não é mais uma alternativa do perfil: {perfis}'),
        { perfis: stale.map(([id]) => nameOf(domain.profiles.find(profile => profile.id === id) ?? { id })).join(', ') }], {
        evidence: stale.map(([id, item]) => id + ' · ' + item.agente + ' · ' + item.modelo),
        impact: [mark('Nessas rotas o perfil sai com o modelo principal, e a economia esperada não acontece.')],
        fixes: [{
          id: 'clear', label: [mark('Retirar essas escolhas')],
          changes: [{ what: [mark('Modelo nas rotas simples')], from: stale.map(([id]) => id).join(', '), to: '—' }],
          patch: withSettings(domain, { lightModels: next }),
        }],
      })
    }
  }
  const loose = active.filter(profile => profile.esforco && profile.esforco !== 'default' && !profile.modelo)
  if (loose.length) {
    add('models.effort', 'info', 'models', [mark('Perfis com esforço definido e sem modelo: {perfis}'), { perfis: loose.map(nameOf).join(', ') }], {
      impact: [mark('O Orca só aceita o esforço junto de um modelo. Sem modelo no perfil, a sessão sobe com o padrão do agente e o esforço não é enviado.')],
      acceptable: true,
    })
  }
  return found
}

// O que o Legion garante sozinho e o que só vale se o agente obedecer. Dito uma vez, com os perfis desta equipe.
export function enforcementFindings(domain) {
  const { found, add } = collector(domain)
  const specialists = domain.profiles.filter(profile => profile.enabled && profile.id !== 'orchestrator')
  const names = list => list.map(nameOf).join(', ')
  const offline = specialists.filter(profile => !profile.permissions?.network || !domain.settings.network)
  const limited = specialists.filter(profile => profile.permissions?.commands?.length)
  const scoped = specialists.filter(profile => profile.permissions?.write && !profile.permissions.paths?.includes('.'))
  const readers = specialists.filter(profile => !profile.permissions?.write)
  add('enforcement.matrix', 'info', 'enforcement', [mark('O que o Legion aplica e o que depende de o agente obedecer')], {
    evidence: [
      [mark('Aplicado: commit, push e PR só saem com a aprovação da pessoa na revisão exata. Merge e deploy o Legion nunca executa.')],
      [mark('Aplicado: prazo da etapa, limites de consumo, número de tentativas e vagas de paralelismo.')],
      [mark('Aplicado: SOUL, skill e tarefa com credencial são recusadas, e a saída de teste com credencial é retida.')],
      ...(scoped.length || readers.length ? [[mark('Conferido depois da sessão: escrita fora do combinado reprova a etapa e fica listada, mas o agente não é impedido de escrever. Vale para {perfis}.'),
        { perfis: names([...scoped, ...readers]) }]] : []),
      ...(offline.length ? [[mark('Só instrução: sem rede para {perfis}. O Orca não oferece isolamento de rede para a sessão.'), { perfis: names(offline) }]] : []),
      ...(limited.length ? [[mark('Só instrução: lista de comandos de {perfis}.'), { perfis: names(limited) }]] : []),
      [mark('Só instrução: MCPs e ferramentas que a sessão herda da configuração local do agente.')],
    ],
    impact: [mark('Onde só há instrução, um agente desobediente ou enganado pelo conteúdo que lê não é barrado: quem segura é a revisão antes de publicar.')],
  })
  if (setting(domain, 'publicationSteps') !== 'separate' && specialists.some(profile => profile.permissions?.write)) {
    add('security.publication', 'info', 'security', [mark('Commit, push e PR saem com um pedido só')], {
      impact: [mark('Depois da aprovação, os três passos seguem juntos. Um erro percebido entre eles já está no remoto.')],
      acceptable: true,
      fixes: [{
        id: 'separate', label: [mark('Pedir cada passo em separado')],
        changes: [{ what: [mark('Passos da publicação')], from: [mark('um pedido para os três')], to: [mark('um pedido para cada')] }],
        patch: withSettings(domain, { publicationSteps: 'separate' }),
      }],
    })
  }
  return found
}

// Texto fixo que cada sessão recebe antes da tarefa. Acima de ~6 mil tokens por sessão, vale oferecer o contexto enxuto.
const heavy = 24 * 1024
const kb = bytes => Math.max(1, Math.round(bytes / 1024)) + ' KB'
export function contextFindings(domain, checks) {
  const { found, add } = collector(domain)
  if (setting(domain, 'context') === 'lean') return found
  const rows = checks.map(({ profile, diagnosis }) => ({ profile, weight: diagnosis.evidence?.weight }))
    .filter(row => row.weight && row.weight.full >= heavy && row.weight.lean <= row.weight.full * 0.6)
  if (!rows.length) return found
  add('context.weight', 'info', 'tokens', [mark('Parte da equipe recebe um briefing fixo pesado em toda sessão')], {
    evidence: rows.map(row => [mark('{perfil}: {atual} por sessão, {enxuto} com o contexto enxuto'),
      { perfil: nameOf(row.profile), atual: kb(row.weight.full), enxuto: kb(row.weight.lean) }]),
    impact: [mark('Skills e arquivos autorizados entram inteiros no briefing, usados ou não. O custo se repete a cada tentativa.')],
    acceptable: true,
    fixes: [{
      id: 'lean', label: [mark('Usar o contexto enxuto')],
      changes: [{ what: [mark('Skills e arquivos no briefing')], from: [mark('texto integral')], to: [mark('resumo e caminho do arquivo')] }],
      patch: withSettings(domain, { context: 'lean' }),
    }],
  })
  return found
}

// Estado guardado pelo Legion: integridade, reservas e retratos sem dono, entregas sem desfecho confirmado.
export function storageFindings(domain, store) {
  const { found, add } = collector(domain)
  if (!store.integrity()) {
    add('store.integrity', 'error', 'storage', [mark('O banco do Legion falhou na verificação de integridade')], {
      impact: [mark('Preserve a pasta de dados e restaure a partir de um backup antes de continuar.')],
    })
    return found
  }
  const trail = store.auditCheck()
  if (!trail.ok) {
    add('audit.chain', 'error', 'security', [mark('A trilha de auditoria foi alterada depois de gravada')], {
      evidence: [[mark('O registro {seq} não confere com o anterior. Registros íntegros antes dele: {n}'), { seq: trail.brokenAt, n: trail.count }]],
      impact: [mark('A partir desse ponto a trilha não prova mais o que aconteceu. Preserve a pasta de dados antes de continuar.')],
    })
  }
  const claims = store.orphanClaims(domain.id)
  if (claims.length) {
    add('store.claims', 'warning', 'storage', [mark('Há reservas de sessão sem tentativa em andamento: {n}'), { n: claims.length }], {
      evidence: claims.map(row => row.id), impact: [mark('Elas ocupam vagas de paralelismo e seguram a fila da equipe.')],
      fixes: [{
        id: 'release', label: [mark('Liberar as reservas órfãs')], repair: 'claims',
        changes: [{ what: [mark('Reservas sem tentativa em andamento')], from: String(claims.length), to: '0' }],
      }],
    })
  }
  const flags = store.orphanFlags()
  if (flags.length) {
    add('store.flags', 'info', 'storage', [mark('Há retratos de checkout de tentativas encerradas: {n}'), { n: flags.length }], {
      impact: [mark('Ocupam espaço no banco e não são mais consultados.')],
      fixes: [{
        id: 'sweep', label: [mark('Apagar os retratos sem uso')], repair: 'flags',
        changes: [{ what: [mark('Retratos de tentativas encerradas')], from: String(flags.length), to: '0' }],
      }],
    })
  }
  const stuck = store.jobs(domain.id).filter(job => job.state === 'unknown')
  if (stuck.length) {
    add('store.unknown', 'warning', 'storage', [mark('Há entregas sem desfecho confirmado pelo Orca: {n}'), { n: stuck.length }], {
      evidence: stuck.map(job => job.request?.title || job.id),
      impact: [mark('Elas seguram reservas e bloqueiam mudanças de formato do banco. Abra cada uma e use “Avisar o Legion”.')],
    })
  }
  return found
}

// Consertos do banco, que não são edição da equipe. Cada um apaga só o que o diagnóstico acabou de apontar.
export function repair(store, domain, kind) {
  if (kind === 'claims') {
    const rows = store.orphanClaims(domain.id)
    store.atomic(() => { for (const row of rows) store.release(row.id) })
    return { repaired: rows.length }
  }
  if (kind === 'flags') {
    const keys = store.orphanFlags()
    store.atomic(() => { for (const key of keys) store.clearFlag(key) })
    return { repaired: keys.length }
  }
  throw new Error('setup')
}

export const sortFindings = list => [...list].sort((a, b) => rank[a.severity] - rank[b.severity] || a.area.localeCompare(b.area) || a.id.localeCompare(b.id))

// Roda cada fonte por conta própria. Uma que falha vira "não conferido", sem esconder o resto nem virar aprovação.
export async function diagnose(domain, sources = {}) {
  const findings = [], skipped = []
  const run = async (area, read) => {
    try { findings.push(...await read()) } catch (error) {
      if (sources.signal?.aborted) throw error
      skipped.push(area)
    }
  }
  await run('team', async () => [...teamFindings(domain, { machine: sources.machine ? await sources.machine() : null }),
    ...projectFindings(domain), ...modelFindings(domain), ...enforcementFindings(domain)])
  if (sources.repositories) await run('repositories', async () => repositoryFindings(domain, await sources.repositories()))
  if (sources.profiles) await run('integrations', async () => {
    const checks = await sources.profiles()
    return [...profileFindings(domain, checks), ...contextFindings(domain, checks)]
  })
  if (sources.store) await run('storage', async () => storageFindings(domain, sources.store))
  for (const [area, read] of Object.entries(sources.extra ?? {})) await run(area, read)
  const sorted = sortFindings(findings)
  const count = severity => sorted.filter(row => row.severity === severity).length
  return { at: Date.now(), revision: domain.revision, findings: sorted, skipped,
    summary: { error: count('error'), warning: count('warning'), info: count('info') } }
}

// Texto corrido para o chat e para a CLI, em português, sem depender do painel.
const plain = value => typeof value === 'string' ? value
  : value[0].replace(/\{(\w+)\}/g, (_, key) => value[1]?.[key] ?? '')
export function reportText(report) {
  const marks = { error: 'ERRO', warning: 'ATENÇÃO', info: 'INFO' }
  const lines = report.findings.map(row => [
    marks[row.severity] + ' · ' + plain(row.title) + (row.accepted ? ' (aceito)' : ''),
    ...row.evidence.map(item => '  evidência: ' + plain(item)),
    ...(row.impact ? ['  impacto: ' + plain(row.impact)] : []),
    ...row.fixes.map(fix => '  correção: ' + plain(fix.label)),
  ].join('\n'))
  return [...lines, ...(report.skipped.length ? ['Não conferido: ' + report.skipped.join(', ')] : [])].join('\n') || 'Nenhum achado.'
}
