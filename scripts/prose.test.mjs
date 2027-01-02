import test from 'node:test'
import assert from 'node:assert/strict'
import { prose } from '../plugin/prose.mjs'

test('texto de resultado: um bloco longo vira parágrafos, com código e critérios em destaque', () => {
  const text = 'Validei a revisao congelada 5e9f25e6 reproduzindo os comandos locais em dois clones descartaveis, conferindo .github/workflows/validate.yml e auditando package-lock.json e docs/engineering/baseline.md contra os criterios da spec aprovada. ' +
    'Os criterios R1.1 a R1.3 passaram, mas o parecer e QA REPROVADO por defeitos em COMMANDS.md nao atualizado (R4.1, R4.2) e citacao imprecisa de tools/fusion.mjs nas linhas 154-162, alem dos bloqueios em R2.3. ' +
    'Restam atualizar COMMANDS.md e consultar o relatorio completo junto a criterios.json.'
  const html = prose(text)
  assert.equal(html.match(/<p>/g).length, 3)
  for (const code of ['5e9f25e6', '.github/workflows/validate.yml', 'package-lock.json', 'docs/engineering/baseline.md', 'COMMANDS.md', 'tools/fusion.mjs', 'criterios.json'])
    assert.ok(html.includes(`<code>${code}</code>`), code)
  assert.equal(html.match(/<code data-ref>R\d\.\d<\/code>/g).length, 5)
  // Números, intervalos e palavras comuns continuam sendo texto.
  assert.doesNotMatch(html, /<code>(?:154-162|REPROVADO|spec)<\/code>/)
})

test('texto de resultado: respeita as quebras de quem escreveu e monta listas', () => {
  const html = prose('Resumo:\n- um `npm test` passou\n- outro **falhou**\n  em dois projetos\n\n1. primeiro\n2. segundo\n## Depois\nfim')
  assert.equal(html, '<div class="lg-prose"><p>Resumo:</p><ul><li>um <code>npm test</code> passou</li><li>outro <b>falhou</b> em dois projetos</li></ul>' +
    '<ol><li>primeiro</li><li>segundo</li></ol><p><b>Depois</b></p><p>fim</p></div>')
  assert.equal(prose('Busca pronta.'), '<div class="lg-prose"><p>Busca pronta.</p></div>')
  assert.equal(prose('linha um\nlinha dois'), '<div class="lg-prose"><p>linha um<br>linha dois</p></div>')
  assert.equal(prose(''), '')
  assert.equal(prose(null), '')
})

test('texto de resultado: nada do texto vira HTML, e nomes e endereços não viram código', () => {
  const html = prose('<img src=x onerror=alert(1)> e `<script>x</script>` com "aspas" em src/<b>.ts')
  assert.doesNotMatch(html, /<img|<script|<b>/)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html, /<code>&lt;script&gt;x&lt;\/script&gt;<\/code>/)
  const plain = prose('Usa Node.js e/ou Next.js, 24/7, versão 1.2.3, em https://exemplo.com/a/b.md')
  assert.doesNotMatch(plain, /<code>/)
})
