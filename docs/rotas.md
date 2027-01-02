# Rotas do Legion

Em **Equipe → Rotas**, escolha uma rota publicada ou um rascunho. Use o grafo ou a lista para selecionar uma etapa. Arraste as etapas ou use os botões **Subir** e **Descer** para mudar a prioridade entre tarefas liberadas ao mesmo tempo. As dependências controlam a ordem obrigatória.

No editor, cada etapa tem tipo, perfil, acesso, dependências, condições, entradas, resultados e recursos. O limite de paralelismo da rota combina com a capacidade informada. Recursos de mesmo nome que envolvam escrita são serializados. Recursos hierárquicos usam `:` como separador, como `workspace:api`; `workspace` abrange todos os seus subescopos. A escrita sem recurso explícito usa `workspace`. Em uma entrega com vários projetos, cada um recebe o próprio escopo, como `workspace:api`. Por isso eles andam em paralelo, e o mesmo perfil pode atuar em projetos diferentes ao mesmo tempo. Declare a leitura dos recursos compartilhados que exigem isolamento. Os recursos descrevem a simulação. A execução aplica também as permissões do domínio e do perfil.

## Etapas condicionais

As condições **Decisão de experiência**, **Revisão de design**, **Impacto documental**, **Lacuna de evidência** e **Automação de testes pelo QA** ligam ou desligam etapas sem editar o grafo. Com a automação ligada, o QA escreve os testes que faltam depois da implementação e antes do congelamento. A etapa exige escrita do perfil QA Engineer nos caminhos de teste, autorizada em **Equipe → Perfis e acessos**. Sem essa permissão, a etapa é recusada quando chega a vez dela. **Equipe → Diagnóstico** aponta o perfil antes disso e oferece a correção.

Nas rotas originais, duas etapas não abrem sessão de agente. A conferência de impacto documental sai da rota: quem implementa aponta, ao terminar, o que a mudança pede de documentação. Sem documentação a escrever, o Reviewer confere essa resposta no diff. Com ela, o Technical Writer parte do apontamento e confere no diff antes de escrever. A revisão é fixada pelo próprio Legion assim que os projetos terminam. Uma etapa que você mudou no editor continua com o especialista definido.

Ao concluir o plano, o orquestrador pode propor ligar ou desligar documentação, revisão de design e automação de testes, com um motivo. O ajuste aparece na decisão de implementação como **Ajuste de rota proposto** e só vale com a aprovação do plano. Etapas anteriores ao plano e etapas já iniciadas não mudam.

## Rotas de manutenção

**Manutenção · dependências** e **Manutenção · achados de segurança** atendem demandas de escopo fechado, como atualizar bibliotecas ou corrigir achados de um scanner de segurança. O orquestrador faz um plano curto, o Developer aplica a mudança e roda build, testes e scanner, o QA confere a regressão e o Reviewer avalia changelog, compatibilidade, falsos positivos e supressões. A verificação final exige, além dos pareceres e da CI, o scanner rodado de novo na revisão congelada sem os achados alvo.

Novos domínios já incluem as duas rotas. Em domínios anteriores, use **Rotas → Adicionar rotas de manutenção**: os modelos entram como rascunho para você revisar e publicar. Escolha a rota em **Nova entrega → Mais opções → Rota**.

## Rascunhos e versões

**Desfazer** e **Refazer** operam sobre as edições locais. **Salvar rascunho** persiste a edição para retomar depois. **Duplicar** cria uma rota sem versão publicada. **Publicar versão** valida a rota e preserva a versão anterior. Em **Versões**, compare a edição com uma versão publicada e use **Restaurar como rascunho** para preparar uma nova publicação.

O grafo pode ser ampliado ou ajustado à largura disponível. Em painéis estreitos, uma lista vertical mostra etapas por onda e suas dependências.

## Simulação

Escolha a etapa da demanda, a capacidade e os sinais de experiência, documentação, revisão visual e evidência. A simulação calcula ondas, dependências e conflitos de recursos localmente. **Simular falha em** destaca as etapas bloqueadas e mostra o retorno previsto, quando houver. Uma correção aponta para uma etapa anterior e aceita uma ou duas tentativas. A simulação não envia mensagens nem despacha especialistas.

| Rota | Regra inicial | Capacidade máxima |
| --- | --- | ---: |
| Consulta | Resposta em leitura ou investigação de uma lacuna | 1 |
| Simples | Plano curto para ajuste local, reversível e de contrato estável | 2 |
| Média | Plano do Planner para mudança de comportamento ou contrato | 2 |
| Complexa | Plano de integração, persistência, compatibilidade ou sincronização, com preparação independente de QA quando houver capacidade | 3 |
| Crítica | Revisão de arquitetura independente e resolução de bloqueios antes da aprovação | 3 |

Consulta e plano ficam em leitura. Na entrega, toda escrita depende de aprovação humana do plano. O QA e o Reviewer emitem pareceres independentes para a mesma revisão imutável, usada também na verificação final. Quando obrigatório, o parecer de design usa essa revisão. A publicação valida essas dependências em todas as combinações de condições declarativas. O executor verifica as autorizações vigentes, os pareceres e a revisão antes de avançar.

## Verificação

```sh
node --test scripts/routes.test.mjs
```

Os testes comparam as cinco rotas com o cálculo de referência em [rota.py](../skills/legion-orchestrator/rota.py) e cobrem bloqueios por ciclo, autorização, dependências, perfis, revisão e contenção de recursos.
