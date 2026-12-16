# Créditos das skills

## Experiência e interface

`legion-product-designer` coordena procedimentos originais do Legion. As seis referências de pesquisa, crítica, sistema de design, redação, acessibilidade e repasse vêm do [Design Plugin da Anthropic](https://github.com/anthropics/knowledge-work-plugins/tree/main/design). Os procedimentos de composição, refinamento, direção visual e contexto do Figma usam como referências [Frontend Design](https://github.com/anthropics/skills/tree/main/skills/frontend-design), [Impeccable](https://github.com/pbakaus/impeccable), [Taste Skill](https://github.com/Leonxlnx/taste-skill) e [Figma MCP](https://developers.figma.com/docs/figma-mcp-server/). São versões locais escritas para os papéis do Legion. Plugins, comandos e serviços externos não acompanham esses procedimentos.

## Diagramas

[Diagram Design 2.6, de Cathryn Lavery](https://github.com/cathrynlavery/diagram-design/tree/649625125295c9befca4151a6c06838d2f735fd4/skills/diagram-design) acompanha Planner e Technical Writer sob [licença MIT](diagram-design/LICENSE). A cópia inclui referências, modelos e utilitários locais. O procedimento respeita os limites de escrita dos dois papéis e omite o envio de issues ao projeto de origem.

## Revisão independente

As skills `legion-reviewer` e `software-design-principles` foram escritas para o fluxo de revisão do Legion. O procedimento local `differential-review` usa como referência o método de [revisão de mudanças da Trail of Bits](https://www.skills.sh/trailofbits/skills/differential-review). O Reviewer reutiliza `verification-before-completion` e a adaptação de `code-review` creditada abaixo.

## Garantia de qualidade

As versões locais de `qa-report`, `webapp-testing` e `detox-skill` foram escritas para os runners de cada projeto. As referências de método são [qa-report](https://www.skills.sh/compozy/compozy/qa-report), de Compozy, [webapp-testing](https://www.skills.sh/anthropics/skills/webapp-testing), da Anthropic, e [detox-skill](https://www.skills.sh/lambdatest/agent-skills/detox-skill), da LambdaTest. A skill `legion-qa-engineer` define o parecer por revisão e reutiliza o diagnóstico em leitura e a verificação de evidências do Legion.

## Documentação

As versões locais de `doc-coauthoring` e `writing-for-agents` são procedimentos escritos para o Legion. As referências de método são [doc-coauthoring](https://skills.sh/anthropics/skills/doc-coauthoring), da Anthropic, e [writing-for-agents](https://skills.sh/mattpocock/skills/writing-for-agents), de Matt Pocock. A skill `legion-technical-writer` coordena a revisão, a escrita em `docs/` e a devolução da worktree ao Developer.

## Implementação

As skills `legion-developer`, `implement`, `tdd`, `developer-debugging` e `verification-before-completion` foram escritas para o Legion. As referências de método são [implement](https://skills.sh/mattpocock/skills/implement) e [tdd](https://skills.sh/mattpocock/skills/tdd), de Matt Pocock, e [executing-plans](https://skills.sh/obra/superpowers/executing-plans), [systematic-debugging](https://skills.sh/obra/superpowers/systematic-debugging) e [verification-before-completion](https://skills.sh/obra/superpowers/verification-before-completion), de obra/superpowers. O Developer pode corrigir e testar dentro do escopo aprovado. O diagnóstico do Researcher continua em leitura.

## Planejamento

As versões locais de `to-spec` e `writing-plans` e a skill `legion-planner` foram escritas para o fluxo de aprovação do Legion. As referências de método são [to-spec](https://skills.sh/mattpocock/skills/to-spec) e [grill-with-docs](https://skills.sh/mattpocock/skills/grill-with-docs), de Matt Pocock, e [writing-plans](https://skills.sh/obra/superpowers/writing-plans), de obra/superpowers. O Planner entrega a especificação e o plano em leitura, sem publicar tickets nem alterar documentos.

## Pesquisa e triagem

As instruções de `research`, `systematic-debugging` e `legion-researcher` foram escritas para o modo de leitura do Legion. As referências de método são [research](https://skills.sh/mattpocock/skills/research) e [triage](https://skills.sh/mattpocock/skills/triage), de Matt Pocock, e [systematic-debugging](https://skills.sh/obra/superpowers/systematic-debugging), de obra/superpowers. O Researcher entrega a investigação na conversa. A criação de arquivos, a delegação, a atualização de issues e a implementação ficam fora desse papel.

## legion-orchestrator e handoff

A skill `legion-orchestrator` usa o fluxo do Legion e adota o princípio de conferir evidências antes da conclusão, descrito em [verification-before-completion](https://github.com/obra/superpowers/tree/main/skills/verification-before-completion). O texto foi escrito para o Orca.

A adaptação de [handoff](https://skills.sh/mattpocock/skills/handoff), de Matt Pocock, usa o canal de mensagens do Orca e preserva a revisão de cada repositório. A licença MIT abaixo também se aplica a essa adaptação.

## code-review, grill-me e grilling

Fonte original em [mattpocock/skills, v1.3.2](https://github.com/mattpocock/skills/tree/v1.3.2).

As cópias do Legion permitem investigar e revisar sem subagentes e usar a especificação ou o diff fornecido pelo Orchestrator. A adaptação de `grilling` consulta decisões já registradas e agrupa apenas perguntas que afetam a solução.

```text
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## humanizer

Fonte original em [blader/humanizer](https://github.com/blader/humanizer).

```text
MIT License

Copyright (c) 2025 Siqi Chen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## i-have-adhd

O [arquivo distribuído](i-have-adhd/SKILL.md) declara a licença MIT nos metadados e não identifica o autor.
