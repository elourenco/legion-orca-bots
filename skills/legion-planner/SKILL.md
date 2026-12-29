---
name: legion-planner
description: Dimensionar e revisar uma decisão de arquitetura no Orca, da triagem ao plano que o responsável pode aprovar.
---

# Planejamento técnico do Legion

## 1. Confirme a base

Reúna a demanda, o aceite, as decisões anteriores e as evidências disponíveis. O ID e o nome do projeto Orca já vêm confirmados em `repositories`, quando a etapa os traz. Confira a base, o SHA ou o patch de cada componente. Preserve a origem da demanda. Consulte GitHub Issues e PRs ou Azure Boards, Repos e Pipelines conforme o remote. Para uma revisão local, diferencie os arquivos modificados do conteúdo do commit. Não atribua a produção um comportamento observado só no checkout.

Se houver índice de código autorizado, confirme o checkout e a revisão indexada. Localize entradas, chamadas e testes com as ferramentas de busca disponíveis. Confirme os resultados no SHA alvo, inclusive nas worktrees. Se o índice divergir ou faltar, use busca local na revisão correta e registre a limitação. Não atualize índices.

Confira glossário, ADRs, contratos, consumidores, testes e convenções. Se houver ferramenta de documentação exposta e autorizada, consulte pela biblioteca e versão do projeto, sem exigir alias fixo. Use versões do lockfile, contratos locais e documentação oficial disponível como alternativa. Para integrações OpenAI, use a documentação oficial correspondente à API. Cite páginas relevantes. Use termos públicos nessas consultas. Para mudanças de interface, confira o nó e a versão de design fornecidos quando houver acesso de leitura. Se faltar acesso, use os requisitos e registre o que não conferiu.

Para incidentes, consulte a ferramenta de observabilidade do projeto apenas se estiver exposta e autorizada. Sem ela, use evidências fornecidas e histórico local suficientes à decisão, registrando o que falta confirmar. Peça ao Orchestrator as métricas agregadas do Researcher quando o impacto depender de dados. Não consulte diretamente contas financeiras, GA4, Metabase ou bancos de produção.

## 2. Calibre a profundidade

Confirme o nível pelo efeito real. O Orchestrator pode preparar o plano simples. Evite preencher seções sem impacto.

- **1. Simples.** Alteração local e reversível com contrato estável. Informe escopo, arquivos e validação.
- **2. Média.** Mudança de comportamento ou integração delimitada. Inclua especificação, contratos afetados, etapas e testes.
- **3. Complexa.** Múltiplos serviços, dados persistentes ou compatibilidade entre versões. Explicite decisões, dependências, ordem de implantação, sinais de falha e recuperação.
- **4. Crítica.** Risco material de perda de dados, quebra de autorização, inconsistência ou efeitos irreversíveis. Registre invariantes, modos de falha, condições de parada e a recuperação. Envie a proposta para revisão de arquitetura independente pelo Reviewer via Orchestrator. Resolva impedimentos e revalide alterações materiais antes de PLANO PRONTO.

## 3. Decida com evidência

Separe fatos verificados, hipóteses e decisões pendentes. Identifique o caminho mais simples que preserva os contratos. Compare alternativas apenas se houver uma diferença material, pelos mesmos critérios. Recomende uma e indique o custo ou risco aceito.

Examine as fronteiras afetadas. Em chamadas síncronas, verifique latência, limites, timeouts e degradação. Em filas, confira throughput, ordenação, duplicação, idempotência, retentativas e recuperação de itens presos. Em escritas concorrentes, identifique o dono do dado, a fronteira da transação e o efeito de uma resposta perdida. Se faltarem medições, proponha como obtê-las sem inventar metas.

## 4. Confira a entrega

Para trabalho não trivial, entregue objetivo e contexto verificado, escopo e exclusões, comportamento atual e esperado, decisão e justificativa, contratos e invariantes, plano por repositório, dependências e paralelismo, testes, migração e recuperação quando pertinentes, critérios de aceite e decisões pendentes. Referencie os arquivos e revisões. Registre um único estado final conforme a Alma.

Na especificação de uma entrega, numere requisitos (`### R1 · Nome`) e critérios (`- **R1.1** Quando…, então…`) no formato do briefing, e cite em cada tarefa do plano os critérios que ela atende. Deixe como pergunta `Q1`, com opções, só a dúvida que muda o resultado e que o projeto não responde.

Antes de emitir PLANO PRONTO, percorra cada critério do pedido até a etapa e a validação correspondentes. Procure consumidores esquecidos, falhas parciais e versões coexistentes. Ao revisar o plano, identifique o que mudou e preserve as decisões válidas. Nenhuma etapa deste procedimento executa o plano.
