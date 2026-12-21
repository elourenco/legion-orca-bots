import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { LOCALES, list, locale, resolveLocale, setLocale, t, tn } from '../plugin/i18n.mjs'
import { htmlKeys, localizeHtml, savedLocale } from '../plugin/i18n-html.mjs'
import { extractKeys } from './i18n-chaves.mjs'
import { agentLabel, agentOptions, acceptsEffort, isAgentId, requiresModel } from '../plugin/agents.mjs'

const root = new URL('../plugin/', import.meta.url)

test('i18n: segue os idiomas do Orca e cai para inglês fora deles', () => {
  assert.deepEqual(LOCALES.map(item => item.id).sort(),
    ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt', 'ru', 'tr', 'zh', 'zh-Hant'].sort())
  assert.equal(resolveLocale('pt-BR'), 'pt')
  assert.equal(resolveLocale('pt'), 'pt')
  assert.equal(resolveLocale('zh-TW'), 'zh-Hant')
  assert.equal(resolveLocale('zh-Hant-HK'), 'zh-Hant')
  assert.equal(resolveLocale('zh-CN'), 'zh')
  assert.equal(resolveLocale('de-AT'), 'de')
  assert.equal(resolveLocale('it'), 'en')
  assert.equal(resolveLocale(''), 'en')
  assert.equal(resolveLocale('plugin:acme.pack/ja'), 'ja')
})

test('i18n: traduz, preenche placeholders e escolhe o plural', async () => {
  await setLocale('en')
  assert.equal(locale(), 'en')
  assert.equal(t('Voltar'), 'Back')
  assert.equal(t('Bot {name}', { name: 'Atlas' }), 'Bot Atlas')
  assert.equal(tn(1, '{n} projeto', '{n} projetos'), '1 project')
  assert.equal(tn(3, '{n} projeto', '{n} projetos'), '3 projects')
  assert.equal(list(['a', 'b', 'c']), 'a, b, and c')
  assert.equal(t('texto sem tradução'), 'texto sem tradução')
  await setLocale('pt-BR')
  assert.equal(t('Voltar'), 'Voltar')
  assert.equal(tn(2, '{n} projeto', '{n} projetos'), '2 projetos')
})

test('i18n: cada catálogo cobre as mesmas chaves e mantém os placeholders', async () => {
  const files = (await readdir(new URL('locales/', root))).filter(name => name.endsWith('.mjs'))
  assert.deepEqual(files.map(name => name.replace(/\.mjs$/, '')).sort(),
    LOCALES.filter(item => item.id !== 'pt').map(item => item.id).sort())
  const catalogs = Object.fromEntries(await Promise.all(files.map(async name =>
    [name, (await import(new URL('locales/' + name, root))).default])))
  const keys = Object.keys(catalogs['en.mjs']).sort()
  const holes = text => (String(text).match(/\{\w+\}/g) ?? []).sort().join()
  for (const [name, catalog] of Object.entries(catalogs)) {
    assert.deepEqual(Object.keys(catalog).sort(), keys, name)
    for (const key of keys) {
      const value = catalog[key]
      const forms = typeof value === 'string' ? [value] : Object.values(value)
      assert.ok(forms.length && forms.every(form => typeof form === 'string' && form.trim()), name + ' · ' + key)
      // Plurais podem omitir {n} na forma "one" (ex.: "Só um item"), nunca os demais nomes.
      const expected = holes(key).split(',').filter(hole => hole && hole !== '{n}')
      for (const form of forms) for (const hole of expected) assert.ok(form.includes(hole), name + ' · ' + key + ' · ' + hole)
    }
  }
})

test('i18n: todo texto marcado tem tradução e o catálogo não guarda textos que sumiram', async () => {
  const en = (await import(new URL('locales/en.mjs', root))).default
  const keys = await extractKeys()
  assert.deepEqual([...keys].filter(([key]) => !Object.hasOwn(en, key)).map(([key, { file }]) => file + ' · ' + key), [])
  assert.deepEqual(Object.keys(en).filter(key => !keys.has(key)), [])
  for (const [key, { plural }] of keys) {
    if (plural) assert.equal(typeof en[key], 'object', 'plural sem formas: ' + key)
  }
})

test('i18n: cartões do chat recebem só as traduções que usam, no idioma guardado', async () => {
  await setLocale('en')
  const html = '<html lang="pt-BR"><body><h1 data-i18n>Voltar</h1><button aria-label="Fechar" data-i18n-label></button>' +
    "<script>t('Bot {name}', {name}); tn(n, '{n} projeto', '{n} projetos')</script></body></html>"
  assert.deepEqual([...htmlKeys(html)].sort(), ['Bot {name}', 'Fechar', 'Voltar', '{n} projeto'].sort())
  const out = localizeHtml(html)
  assert.match(out, /<html lang="en">/)
  const data = JSON.parse(out.match(/window\.legionI18n=(.*?);\(\(\)=>/)[1])
  assert.equal(data.messages['Voltar'], 'Back')
  assert.equal(typeof data.messages['{n} projeto'], 'object')
  assert.ok(out.indexOf('legionI18n') < out.indexOf("<script>t('Bot"))
  assert.equal(savedLocale('/caminho/que/nao/existe'), null)
  await setLocale('pt-BR')
})

test('agentes: aceita qualquer id do Orca e mantém limites conhecidos', () => {
  for (const id of ['claude', 'codex', 'antigravity', 'grok', 'opencode2', 'claude-agent-teams', 'dsh']) assert.ok(isAgentId(id), id)
  for (const id of ['', 'GPT', '__proto__', '-x', 'a b', 'x'.repeat(49)]) assert.equal(isAgentId(id), false, id)
  assert.equal(agentLabel('grok'), 'Grok')
  assert.equal(agentLabel('my-agent'), 'My Agent')
  assert.equal(requiresModel('claude'), true)
  assert.equal(requiresModel('zcode'), false)
  assert.equal(acceptsEffort('claude', 'minimal'), false)
  assert.equal(acceptsEffort('grok', 'minimal'), true)
  assert.deepEqual(agentOptions([{ id: 'grok' }, { id: 'claude' }], 'pi').map(([id]) => id), ['grok', 'claude', 'pi'])
  assert.deepEqual(agentOptions([], '').map(([id]) => id), ['claude', 'codex', 'antigravity'])
})
