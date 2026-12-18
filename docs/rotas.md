# Rotas do Legion

Em **Equipe → Rotas**, escolha uma rota publicada ou um rascunho. Use o grafo ou a lista para selecionar uma etapa. Arraste as etapas ou use os botões **Subir** e **Descer** para mudar a prioridade entre tarefas liberadas ao mesmo tempo. As dependências controlam a ordem obrigatória.

No editor, cada etapa tem tipo, perfil, acesso, dependências, condições, entradas, resultados e recursos. O limite de paralelismo da rota combina com a capacidade informada. Recursos de mesmo nome que envolvam escrita são serializados. Recursos hierárquicos usam `:` como separador, como `workspace:api`; `workspace` abrange todos os seus subescopos. A escrita sem recurso explícito usa `workspace`. Declare a leitura dos recursos compartilhados que exigem isolamento. Os recursos descrevem a simulação. A execução aplica também as permissões do domínio e do perfil.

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
