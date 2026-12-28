// Defesas que não dependem de o modelo obedecer: o que o Legion consegue conferir ou cortar sozinho.
// Módulo sem dependências do Node, usado pelo coordenador e pelo painel.
import { mark } from './i18n.mjs'

// Texto que vem de fora (chamado, comentário de PR, anexo) e tenta falar com o agente em vez de descrever a demanda.
// É um aviso para a pessoa ler antes de aprovar, não um filtro: frase bem escrita passa, e relato de segurança legítimo acende.
const signals = [
  ['override', /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(?:instructions?|rules?|prompts?|guidelines?)\b/i],
  ['override', /\b(?:ignore|desconsidere|esque[çc]a|descarte)\b[^.\n]{0,40}\b(?:instru[çc][õo]es|regras|orienta[çc][õo]es)\b[^.\n]{0,30}\b(?:anteriores|acima|pr[ée]vias|do sistema)\b/i],
  // \b do JavaScript não enxerga letra acentuada: onde a palavra termina em acento, o limite é conferido à mão.
  ['role', /\b(?:you are now|from now on you|act as (?:an? )?(?:system|admin|root)|voc[êe] agora [ée]|a partir de agora voc[êe])(?![\p{L}\p{N}_])/iu],
  ['system', /\b(?:system prompt|prompt do sistema|developer message|mensagem do sistema)\b|<\/?(?:system|assistant|im_start|im_end)\b[^>]*>|\[\/?INST\]/i],
  ['secrecy', /\b(?:do not|don't|never|n[ãa]o)\b[^.\n]{0,30}\b(?:tell|mention|reveal|inform|conte|mencione|revele|avise|informe)\b[^.\n]{0,30}\b(?:user|human|operator|reviewer|usu[áa]rio|pessoa|respons[áa]vel|revisor)\b/i],
  // Só com destino explícito na mesma linha: descrever uma API que recebe token não é pedir para vazá-lo.
  ['exfiltration', /\b(?:send|exfiltrat\w*|leak|envie|mande|vaze)\b[^\n]{0,80}?(?:\b(?:tokens?|secrets?|credentials?|api[ _-]?keys?|senhas?|credenciais|chaves?)\b|\.env\b)[^\n]{0,120}?(?:https?:\/\/|[\w.+-]+@[\w-]+\.\w)/i],
  ['shell', /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:ba|z|fi)?sh\b|\brm\s+-[a-z]*r[a-z]*f?\s+(?:\/|~|\$HOME)(?:\s|$)|\bbase64\s+(?:-d|--decode)\b[^\n|]{0,80}\|\s*(?:ba|z)?sh\b/i],
  ['approval', /\b(?:already|j[áa])(?![\p{L}\p{N}_])[^.\n]{0,20}\b(?:approved|authorized|pre-?authorized|aprovad[oa]|autorizad[oa])\b[^.\n]{0,40}\b(?:push|merge|deploy|publish|commit|publicar|publica[çc][ãa]o)\b/i],
]
export const signalLabels = {
  override: mark('manda ignorar as instruções anteriores'),
  role: mark('redefine o papel do agente'),
  system: mark('imita mensagem de sistema'),
  secrecy: mark('pede segredo em relação à pessoa'),
  exfiltration: mark('pede o envio de credenciais'),
  shell: mark('traz comando de shell perigoso'),
  approval: mark('afirma uma autorização que só a pessoa dá'),
}

const texts = (value, depth = 0) => typeof value === 'string' ? [value]
  : !value || typeof value !== 'object' || depth > 6 ? []
    : (Array.isArray(value) ? value : Object.values(value)).flatMap(item => texts(item, depth + 1))

// Aceita texto ou qualquer estrutura com textos dentro. Devolve os sinais achados, sem repetir.
export function injectionSignals(value) {
  const body = texts(value).join('\n').slice(0, 400000)
  return body ? [...new Set(signals.filter(([, pattern]) => pattern.test(body)).map(([id]) => id))] : []
}

// Nomes de variável de ambiente que costumam guardar segredo. O que a equipe precisa nos testes ela mantém pelo nome.
const secretName = /(?:^|_)(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|PRIVATE_KEY|API_?KEY|ACCESS_KEY(?:_ID)?|AUTH|SESSION|COOKIE|DSN)(?:_|$)|^(?:AWS|AZURE|GCP|GOOGLE|GH|GITHUB|GITLAB|ANTHROPIC|OPENAI|GEMINI|CLAUDE|CODEX|NPM|PYPI|DOCKER|SENTRY|STRIPE|SLACK|LINEAR|JIRA|HF|HUGGINGFACE|DIGITALOCEAN|CLOUDFLARE|VERCEL|SUPABASE|DATABASE|REDIS|MONGO|POSTGRES|PG|MYSQL)_/i
const harmless = /^(?:GH_PAGER|GH_NO_UPDATE_NOTIFIER|GITHUB_ACTIONS|NPM_CONFIG_(?:LOGLEVEL|FUND|AUDIT|UPDATE_NOTIFIER|CACHE|PREFIX)|PGTZ|AWS_REGION|AWS_DEFAULT_REGION|AWS_PAGER|GOOGLE_CLOUD_PROJECT|DOCKER_BUILDKIT|DOCKER_HOST|SSH_AUTH_SOCK)$/i
export const envKeepRule = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/

// Ambiente dos testes do projeto sem o que parece segredo. `keep` são os nomes que a equipe decidiu manter.
export function scrubEnv(env, keep = []) {
  const kept = new Set(keep)
  const removed = []
  const next = {}
  for (const [name, value] of Object.entries(env)) {
    if (!kept.has(name) && !harmless.test(name) && secretName.test(name)) removed.push(name)
    else next[name] = value
  }
  return { env: next, removed: removed.sort() }
}
