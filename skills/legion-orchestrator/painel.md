# Painel de progresso no Orca

Use em entregas de nível 3 ou 4 com item local da demanda, no grupo e chat confirmados. O Lead é o único responsável pelos marcos. Ao retomar, confira o item, os repasses e as fontes das etapas. Para uma consulta em leitura, use só os marcos existentes. Nunca escreva no item para atender uma consulta de status.

## Registre uma vez

No acompanhamento autorizado, use o próprio comentário do marco, sem duplicá-lo em outro registro. Leia `orca bot item show <id> --json`. Para gravar, use `orca bot item set <id> --expected-version <versão> --comment-file - --json` com o texto em stdin. Preserve perguntas, plano e aceite. Em conflito ou resposta incerta, releia e reconcilie antes de aplicar apenas o que falta. Não reenvie por silêncio.

Comece com `Marco · título curto`. Inclua uma linha por mudança, com os separadores literais abaixo. Use texto simples sanitizado. Um comentário inicial poderia ser

```text
Marco · Validação local da exportação
Frente · API | Developer concluiu os testes locais
Frente · Portal | Aguarda o catálogo
Ação · Confirmar o catálogo no item
Dependência · Só o portal aguarda o catálogo
Próximo · QA e Reviewer avaliam a API
Revisão · Exportação local / API a1b2c3d / portal b1c2d3e
```

Em outro comentário, registre os pareceres da mesma revisão e as mudanças de estado.

```text
Marco · Correção necessária no filtro
QA · Exportação local / API a1b2c3d / portal b1c2d3e | QA APROVADO nos testes locais
Review · Exportação local / API a1b2c3d / portal b1c2d3e | COM BLOQUEIOS no filtro
Frente · API | Em correção
Próximo · Developer corrige o filtro
```

- Use rótulos estáveis para as frentes. Informe o responsável e a evidência curta no valor. Acrescente `Decisão · texto` para separar uma escolha opcional da ação necessária. Para retirar uma pendência resolvida, use por exemplo `Ação · -` ou `Frente · Portal | -`. Os campos omitidos continuam valendo.
- Em `Revisão`, inclua escopo, ambiente e SHA ou hash do patch imutável de cada repositório. Os exemplos abreviam as referências. Mude a chave ao trocar qualquer alvo. Atualize também as frentes afetadas. Enquanto não houver novo alvo fixado, use `Revisão · -` para invalidar a anterior. A troca limpa os pareceres apresentados. `QA`, `Review`, `Design` e `CI` usam a chave exata seguida de ` | ` e do resultado. Registre preparação como frente. Um resultado tardio pertence ao histórico da versão correspondente.
- Mantenha perguntas nativas, anexos e evidências detalhadas fora desses comentários estruturados. Nunca copie entradas externas, segredos, nomes privados, logs ou caminhos locais no painel. O painel não autoriza ações nem decide o aceite.

## Mostre quando útil

Em uma retomada com mudanças relevantes ou pedido de visão do fluxo, confirme suporte a visuais inline, diretório `ORCA_CHAT_SCRATCH_DIR` da sessão e permissão para gerar a visualização. Na pasta do bot, para o exemplo de item 42, use o executável da sessão e JSON integral, sem `--after` nem filtros de saída.

```sh
orca bot item show 42 --json | python3 skills/legion-orchestrator/painel.py 42
```

Substitua 42 nos dois argumentos pelo número confirmado. Com RTK, use `rtk bypass orca` e `rtk bypass python3`. Confira se o último marco ainda representa os fatos e as decisões. Se válido, dê o resumo e o link do item e reproduza a diretiva `::orca-visual` retornada em linha própria, fora de bloco de código. Preserve o formato de uma frase e link para planos e specs. Não gere um visual por repasse.

O arquivo é uma fotografia local da consulta. O histórico mostra até 20 marcos recentes em ordem de registro, com horário local do host. Em tela estreita, selecione o marco pelo menu. Cada visual tem nome próprio e menos de 512 KiB. Sem suporte, permissão, dados válidos ou com estado desatualizado, responda em texto com avanço, pendências, próximo responsável e link confirmado. Não publique em outro serviço.

Para testar, use item fictício autorizado e os dois comentários acima. Troque a revisão, registre QA atrasado da primeira versão e selecione os três marcos. Confira que só o anterior conserva seus pareceres e que a ação do portal persiste até ser removida. Repita sem suporte a visuais e confira a resposta em texto.
