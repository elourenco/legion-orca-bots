import { metricsOf } from './consumption.mjs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { containsCredential } from './profiles.mjs'
import { nodeTypes } from './routes.mjs'
import { mark, t, tn } from './i18n.mjs'
import { localizeHtml, syncLocale } from './i18n-html.mjs'

const uri = 'ui://legion/execution.html'
const mimeType = 'text/html;profile=mcp-app'
const resourceMeta = { ui: { csp: {}, availableDisplayModes: ['inline', 'fullscreen'] } }
const resource = { name: mark('Execução Legion'), uri, mimeType, _meta: resourceMeta }
const jobStates = ['queued', 'running', 'paused', 'decision', 'blocked', 'unknown', 'cancelling', 'cancelled', 'done']
const stepStates = ['pending', 'ready', 'decision', 'starting', 'running', 'unknown', 'stopping', 'done', 'failed', 'blocked', 'cancelled']
const decisionStates = ['open', 'approved', 'changes', 'obsolete', 'cancelled']
const diagnosticsStates = ['failed', 'blocked', 'unknown', 'cancelled']
// Rótulos dos estados: traduzidos na hora de exibir (t(states[x])).
const states = {
  queued: mark('Na fila'), running: mark('Em execução'), paused: mark('Pausada'), decision: mark('Aguardando decisão'),
  blocked: mark('Bloqueada'), unknown: mark('Estado a confirmar'), cancelling: mark('Cancelando'), cancelled: mark('Cancelada'), done: mark('Concluída'),
  pending: mark('Aguardando dependências'), ready: mark('Pronta'), starting: mark('Iniciando'), stopping: mark('Interrompendo'),
  failed: mark('Falhou'), open: mark('Pendente'), approved: mark('Aprovada'), changes: mark('Ajustes solicitados'), obsolete: mark('Obsoleta'),
}
const metricKeys = ['inputTokens', 'outputTokens', 'cacheTokens', 'toolCalls']
const maxLineBytes = 256 * 1024
const control = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u
const links = /\b[a-z][a-z0-9+.-]*:\/\/|(?:^|\s)(?:~\/|\/(?:Users|home|tmp|Volumes|var|etc)\/|[a-z]:[\\/])/iu
const text = (maxLength, minLength = 0) => ({ type: 'string', maxLength, minLength })
const id = { ...text(96, 1), pattern: '^[a-z0-9][a-z0-9_-]*$' }
const revision = { ...text(128), pattern: '^[0-9a-f]*$' }
const integer = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
const nullableCount = { ...integer, type: ['integer', 'null'] }
const objects = properties => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) })
const items = (schema, maxItems) => ({ type: 'array', items: schema, maxItems })
const values = enumeration => ({ type: 'string', enum: enumeration })
const inputSchema = objects({
  schema: { type: 'integer', const: 1 },
  domain: text(128, 1),
  execution: objects({
    id, version: integer, title: text(160, 1), state: values(jobStates), route: text(160, 1),
    routeVersion: integer, revision, updatedAt: { ...integer, maximum: 8640000000000000 },
  }),
  steps: items(objects({
    id, label: text(180, 1), type: values(Object.keys(nodeTypes)), state: values(stepStates), profile: text(80), summary: text(520),
    plan: { type: 'boolean' },
  }), 120),
  decisions: items(objects({ id, stepId: id, question: text(250, 1), state: values(decisionStates) }), 30),
  evidence: items(objects({ stepId: id, label: text(120, 1), revision }), 40),
  diagnostics: items(objects({ stepId: id, state: values(diagnosticsStates), label: text(250, 1) }), 30),
  usage: objects({
    attempts: integer, observedAttempts: integer, ...Object.fromEntries(metricKeys.map(key => [key, nullableCount])),
  }),
})

const tool = {
  name: 'legion_execution',
  description: 'Mostra a projeção JSON do comando Legion no contexto verificado do chat atual. Use somente a projeção devolvida pelo comando. Para atualizar, consulte novamente a mesma execução neste chat.',
  annotations: { title: 'Execução Legion', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema,
  outputSchema: inputSchema,
  _meta: { ui: { resourceUri: uri } },
}

const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
const safeCount = value => Number.isSafeInteger(value) && value >= 0

function matches(value, schema) {
  if (value === null) return Array.isArray(schema.type) && schema.type.includes('null')
  if (schema.type === 'object') {
    return plain(value) && Object.keys(value).length === schema.required.length &&
      schema.required.every(key => Object.hasOwn(value, key) && matches(value[key], schema.properties[key]))
  }
  if (schema.type === 'array') {
    return Array.isArray(value) && value.length <= schema.maxItems && Array.from(value).every(item => matches(item, schema.items))
  }
  if (schema.type === 'integer' || Array.isArray(schema.type)) {
    return safeCount(value) && (schema.const === undefined || value === schema.const) &&
      (schema.maximum === undefined || value <= schema.maximum)
  }
  if (schema.type === 'boolean') return typeof value === 'boolean'
  return typeof value === 'string' &&
    (schema.enum ? schema.enum.includes(value) : value.length >= schema.minLength && value.length <= schema.maxLength) &&
    (!schema.pattern || new RegExp(schema.pattern).test(value)) &&
    !control.test(value) && !links.test(value) && !containsCredential(value)
}

function validate(data) {
  if (!matches(data, inputSchema)) throw new Error('input')
  const steps = new Set(data.steps.map(step => step.id))
  const decisions = new Set(data.decisions.map(decision => decision.id))
  if (steps.size !== data.steps.length || decisions.size !== data.decisions.length ||
      [...data.decisions, ...data.evidence, ...data.diagnostics].some(row => !steps.has(row.stepId)) ||
      data.usage.observedAttempts > data.usage.attempts ||
      (!data.usage.observedAttempts && metricKeys.some(key => data.usage[key] !== null))) throw new Error('input')
  return data
}

function projectText(value, limit, fallback = '') {
  if (typeof value !== 'string' || containsCredential(value)) return fallback
  const source = value.replace(/\s+/gu, ' ').trim()
  if (!source || control.test(source) || links.test(source)) return fallback
  if (source.length <= limit) return source
  return [...source.slice(0, limit - 1)].join('').replace(/[\ud800-\udbff]$/u, '') + '…'
}

function recent(list, limit) {
  return Array.isArray(list) ? list.slice(-limit) : []
}

function collectUsage(nodes) {
  const usage = { attempts: 0, observedAttempts: 0, ...Object.fromEntries(metricKeys.map(key => [key, null])) }
  const overflow = new Set()
  for (const step of nodes) {
    for (const attempt of step.attempts ?? []) {
      usage.attempts++
      const metrics = metricsOf(attempt)
      if (!metricKeys.some(key => safeCount(metrics[key]))) continue
      usage.observedAttempts++
      for (const key of metricKeys) {
        const n = metrics[key]
        if (!safeCount(n) || overflow.has(key)) continue
        const total = (usage[key] ?? 0) + n
        if (safeCount(total)) usage[key] = total
        else {
          overflow.add(key)
          usage[key] = null
        }
      }
    }
  }
  return usage
}

// The caller has already resolved both records and proved their chat membership.
export function chatSnapshot(job, domain) {
  if (!plain(job) || !plain(domain) || job.domainId !== domain.id || job.botId !== domain.botId ||
      !Array.isArray(job.nodes) || job.nodes.length > 120) throw new Error('context')
  const profiles = new Map((domain.profiles ?? []).map(profile => [profile.id, profile.nome]))
  const steps = job.nodes.map(entry => ({
    id: entry.id,
    label: projectText(entry.label, 180, nodeTypes[entry.type] ? t(nodeTypes[entry.type]) : t('Etapa')),
    type: entry.type,
    state: entry.state,
    profile: projectText(profiles.get(entry.profileId), 80),
    summary: projectText(entry.result?.summary, 520),
    plan: entry.outputs?.includes('plano') === true,
  }))
  const open = (job.decisions ?? []).filter(entry => entry.state === 'open').slice(0, 30)
  const resolved = open.length < 30 ? recent((job.decisions ?? []).filter(entry => entry.state !== 'open'), 30 - open.length) : []
  const reference = value => value && typeof value === 'string' && /^[0-9a-f]{1,128}$/.test(value) ? value : ''
  return validate({
    schema: 1,
    domain: projectText(domain.name, 128, t('Domínio Legion')),
    execution: {
      id: job.id,
      version: job.version,
      title: projectText(job.request?.title, 160, t('Execução Legion')),
      state: job.state,
      route: projectText(job.route, 160, t('Rota Legion')),
      routeVersion: job.routeVersion,
      revision: reference(job.revision),
      updatedAt: job.events?.at(-1)?.at ?? job.createdAt,
    },
    steps,
    decisions: [...open, ...resolved].map(entry => ({
      id: entry.id, stepId: entry.stepId, question: projectText(entry.question, 250, t('Decisão da execução')),
      state: entry.state,
    })),
    evidence: recent(job.artifacts, 40).map(entry => ({
      stepId: entry.stepId, label: projectText(entry.label, 120, t('Evidência registrada')), revision: reference(entry.revision),
    })),
    diagnostics: steps.filter(entry => diagnosticsStates.includes(entry.state)).slice(0, 30).map(entry => ({
      stepId: entry.id, state: entry.state, label: projectText(entry.summary, 250, t(states[entry.state])),
    })),
    usage: collectUsage(job.nodes),
  })
}

// Vai em cada resposta: uma conversa antiga ainda tem na memória a skill anterior.
// A pessoa escolhe no chat, em cartão. A decisão também pode sair do painel: com o cartão aberto, o aviso
// do painel espera na fila, por isso o orquestrador confere o registro assim que o cartão volta.
const askInCard = 'Diga a versão em uma frase e faça uma única pergunta nesta conversa com a ferramenta nativa de pergunta da sessão ' +
  '(AskUserQuestion, request_user_input, ask_question ou ask), para o cartão aparecer no chat com as três opções, na ordem dada. ' +
  'A primeira só abre a confirmação em Fluxo. Sem essa ferramenta, escreva a pergunta e as opções na mensagem final e encerre o turno. ' +
  'Quando o cartão voltar, com resposta ou sem, consulte show antes de registrar: se a decisão já saiu do painel, siga continue e não grave a intenção.'

export function implementationQuestion(binding) {
  return {
    delivery: askInCard,
    binding,
    title: t('Implementação') + ' · v' + binding.revision,
    question: t('Como você quer seguir com esta versão?'),
    options: [
      { id: 'implement', label: t('Abrir confirmação'), description: t('Abrir a confirmação no painel Legion.') },
      { id: 'changes', label: t('Pedir ajustes'), description: t('Indicar o que precisa mudar na especificação ou no plano.') },
      { id: 'defer', label: t('Agora não'), description: t('Deixar a decisão pendente.') },
    ],
  }
}

export function chatHelp() {
  return {
    text: [
      'Envie a demanda nesta aba local ou na aba Home do bot. Você pode escrever em linguagem natural ou usar um destes formatos.',
      '',
      '- `Consulta: <pergunta>` para investigar e responder em leitura.',
      '- `Plano: <objetivo>` para planejar até a publicação do plano.',
      '- `Entrega: <objetivo>` para iniciar o fluxo de entrega com as aprovações no painel.',
      '- `status` para consultar o andamento das demandas desta conversa.',
      '- `diagnóstico` para conferir rotas, permissões e o estado guardado da equipe.',
      '',
      'Acompanhe o andamento nesta conversa e em Fluxo no painel Legion. O painel também permite abrir uma nova entrega.',
    ].join('\n'),
  }
}

export function render(input) {
  const data = validate(input)
  const { execution, steps, decisions, evidence, diagnostics, usage } = data
  const open = decisions.filter(decision => decision.state === 'open')
  const lines = [
    t('Legion · {title} · {state}', { title: execution.title, state: t(states[execution.state]) }),
    t('{domain} · {route} v{routeVersion} · execução {id} / v{version}', {
      domain: data.domain, route: execution.route, routeVersion: execution.routeVersion, id: execution.id, version: execution.version,
    }),
    [
      tn(steps.length, '{n} etapa', '{n} etapas'),
      tn(open.length, '{n} decisão pendente', '{n} decisões pendentes'),
      tn(evidence.length, '{n} evidência', '{n} evidências'),
      tn(diagnostics.length, '{n} registro de diagnóstico', '{n} registros de diagnóstico'),
    ].join(' · '),
    ...steps.slice(0, 12).map(step => step.label + ' · ' + t(states[step.state])),
    ...open.slice(0, 5).map(decision => t('Decisão: {question}', { question: decision.question })),
    tn(usage.attempts, '{n} tentativa · métricas observadas em {observed}', '{n} tentativas · métricas observadas em {observed}',
      { observed: usage.observedAttempts }),
  ]
  if (execution.revision) lines.push(t('Revisão: {revision}', { revision: execution.revision }))
  if (usage.observedAttempts) {
    const labels = {
      inputTokens: value => t('entrada: {value}', { value }), outputTokens: value => t('saída: {value}', { value }),
      cacheTokens: value => t('cache: {value}', { value }), toolCalls: value => t('chamadas: {value}', { value }),
    }
    for (const key of metricKeys) if (usage[key] !== null) lines.push(labels[key](usage[key]))
  }
  return { content: [{ type: 'text', text: lines.join('\n') }], structuredContent: data }
}

const unavailable = () => ({ isError: true, content: [{ type: 'text', text: t('Dados indisponíveis. Consulte a execução no chat atual ou no painel Legion.') }] })
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const replyError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
const documentUri = 'ui://legion/documents.html'
const documentResource = {name:mark('Documentos Legion'), uri:documentUri, mimeType,
  _meta:{ui:{csp:{},prefersBorder:false}}}
const properties = {domainId:text(100,1),jobId:text(100,1),revision:{type:'integer',minimum:1}}
function documentTool(open) {
  const fields = open ? {...properties,kind:values(['spec','plan'])} : properties
  return {
    name:open ? 'legion_open_document' : 'legion_documents',
    description:open ? 'Abrir o documento no painel Legion.' : 'Exibir o cartão da versão publicada de uma demanda Legion.',
    inputSchema:{type:'object',properties:fields,required:Object.keys(fields),additionalProperties:false},
    annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
    _meta:open ? {ui:{visibility:['app']}} : {ui:{resourceUri:documentUri},'ui/resourceUri':documentUri}
  }
}
const documentTools = [documentTool(false),documentTool(true)]
let html
let documentHtml
// Nome do recurso no idioma ativo (aparece para a pessoa no chat).
const named = entry => ({ ...entry, name: t(entry.name) })

export async function respond(request, botId) {
  const { id, method, params } = request ?? {}
  if (!plain(request) || request.jsonrpc !== '2.0' || typeof method !== 'string' ||
    (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id))) {
    return replyError(null, -32600, 'Invalid Request')
  }
  if (id === undefined) return undefined
  // Os cartões e textos do chat seguem o idioma que o painel guardou.
  await syncLocale()
  const reply = result => ({ jsonrpc: '2.0', id, result })
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'legion', version: '1.0.0' },
      })
    case 'ping': return reply({})
    case 'tools/list': return reply({ tools: botId ? [tool,...documentTools] : [tool] })
    case 'resources/list': return reply({ resources: botId ? [named(resource),named(documentResource)] : [named(resource)] })
    case 'resources/templates/list': return reply({ resourceTemplates: [] })
    case 'resources/read':
      if (botId && params?.uri === documentUri) {
        documentHtml ??= await readFile(new URL('./document-card.html',import.meta.url),'utf8')
        return reply({contents:[{...named(documentResource),text:localizeHtml(documentHtml)}]})
      }
      if (params?.uri !== uri) return replyError(id, -32002, 'Unknown resource')
      html ??= await readFile(new URL('./chat.html', import.meta.url), 'utf8')
      return reply({ contents: [{ uri, mimeType, text: localizeHtml(html), _meta: resourceMeta }] })
    case 'tools/call':
      if (botId && documentTools.some(t => t.name === params?.name)) {
        try {
          const {documentCard} = await import('./document-navigation.mjs')
          const open = params.name === documentTools[1].name
          const data = await documentCard(botId,params.arguments,open)
          const text = open ? t('Painel Legion') : t('{title} · Versão {revision} · Fluxo → entrega → Documentos → versão {revision}',
            { title: data.title, revision: data.revision })
          return reply({content:[{type:'text',text}],structuredContent:data})
        } catch { return reply(unavailable()) }
      }
      if (params?.name !== tool.name) return replyError(id, -32602, 'Unknown tool')
      try { return reply(render(params.arguments)) }
      catch { return reply(unavailable()) }
    default: return replyError(id, -32601, 'Method not found')
  }
}

export async function serveStdio(input = process.stdin, output = process.stdout, botId) {
  let buffer = Buffer.alloc(0)
  let overflow = false
  const send = async reply => {
    if (reply && !output.write(JSON.stringify(reply) + '\n')) await once(output, 'drain')
  }
  for await (const data of input) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
    let start = 0
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start)
      const end = newline === -1 ? chunk.length : newline
      if (buffer.length + end - start > maxLineBytes) overflow = true
      if (!overflow) buffer = Buffer.concat([buffer, chunk.subarray(start, end)])
      if (newline === -1) break
      if (overflow) await send(replyError(null, -32700, 'Request too large'))
      else {
        let request
        try { request = JSON.parse(buffer.toString('utf8')) }
        catch { await send(replyError(null, -32700, 'Parse error')) }
        if (request !== undefined) {
          try { await send(await respond(request, botId)) }
          catch { await send(replyError(request?.id ?? null, -32603, 'Internal error')) }
        }
      }
      buffer = Buffer.alloc(0)
      overflow = false
      start = newline + 1
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length === 3 && process.argv[2] === '--stdio') await serveStdio()
  else if (process.argv.length === 5 && process.argv[2] === '--stdio' && process.argv[3] === '--bot' &&
    /^[a-f0-9-]{36}$/i.test(process.argv[4])) await serveStdio(process.stdin,process.stdout,process.argv[4])
  else {
    process.stderr.write('Uso: node plugin/chat.mjs --stdio\n')
    process.exitCode = 1
  }
}
