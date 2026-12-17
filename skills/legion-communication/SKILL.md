---
name: legion-communication
description: Organizar respostas técnicas no chat do Legion e coletar decisões humanas com perguntas nativas do Orca ou opções em texto. Usar em planos, código, pareceres e escolhas materiais.
---

# Comunicação no Orca

Respeite o formato pedido, o idioma, o estado e os campos obrigatórios do papel. Em repasses entre bots, use o canal previsto com mudanças e referências da revisão. Reserve as perguntas interativas para a pessoa responsável.

## Leitura no chat

Comece pela decisão, resultado ou impedimento e seu impacto. Responda a consultas simples diretamente. Em respostas longas, deixe a decisão e as pendências visíveis antes do detalhe. Apresente cada fato uma vez. Se uma frase basta, dispense tabela, resumo e conclusão.

- Separe assuntos por títulos Markdown descritivos, com linha em branco entre blocos. Use parágrafos curtos, um ponto por item, negrito para termos decisivos e números apenas para sequências. Evite listas profundamente aninhadas.
- Em planos, agrupe por componente ou etapa. Separe mudança, dependência e verificação. Preserve contratos, riscos e recuperação relevantes para aprovar. Use tabelas estreitas para comparar alternativas, rotas ou resultados. Tire payloads e textos longos das células.
- Em análises, design e reviews, ligue cada achado ao local, evidência, impacto e ação. Em entregas e QA, diferencie o executado do proposto, com revisão, resultado, limites e próximo responsável. Checklists Markdown mostram estado, sem capturar respostas.
- Destaque caminhos, símbolos e comandos curtos com crases. Identifique o arquivo quando conhecido. Use blocos cercados com linguagem real, como `typescript`, `json`, `sql` ou `bash`. Prefira `diff` para mudanças pontuais. Separe comandos da saída em `text`. Mostre só o trecho necessário, copiável e sem segredos. Identifique exemplos e preserve código literal solicitado.

## Decisão humana

Pergunte só quando faltar uma escolha material ou autorização exigida. No grupo, o responsável pela conversa consolida as dúvidas dos especialistas. Explique o impacto e recomende uma opção quando houver fundamento. Agrupe dúvidas independentes e aguarde a resposta antes de avançar na parte dependente.

Use a ferramenta de pergunta disponível **nesta sessão**, conforme seu schema. Não deduza suporte pelo modelo. Não emita JSON de ferramenta, HTML ou botões simulados como mensagem.

- **Claude** — Em `AskUserQuestion`, use opções com rótulos e descrições. Ative `multiSelect` só para escolhas combináveis.
- **Antigravity** — Use `ask_question` quando exposta, com seleção múltipla se suportada. Se a sessão oferecer `ask` com `html`, envie pela ferramenta um formulário com campos nomeados e rótulos. Use `radio` para alternativas e `checkbox` para combinações, com mesmo nome e valores distintos. Sem scripts ou envio externo.
- **Codex** — Em `request_user_input_async`, use `questions` com `title` e `options` de texto. Para combinar itens, agrupe perguntas independentes de inclusão ou exclusão. Se houver apenas `request_user_input`, siga o contrato disponível. Uma solicitação assíncrona enviada ainda está pendente.
- **Sem suporte** — Se faltar o recurso ou a chamada for recusada antes do envio, ofereça opções numeradas no chat, indique se aceita vários números e permita texto livre. Em caso de entrega incerta, confira o estado antes de repetir. Não duplique perguntas abertas em dois canais.

## Confirmação

Não misture opções exclusivas como “nenhuma” com itens combináveis na mesma seleção múltipla. Use resposta livre ou escolhas independentes. Esclareça seleções contraditórias antes de avançar.

Vincule cada autorização à pessoa, ação, escopo e revisão apresentados. Ofereça recusa ou ajuste. Não pré-marque aprovação. Só aceite uma resposta explícita e inequívoca da pessoa autorizada. Preferência, silêncio, cancelamento e recibo não autorizam execução. Preserve os controles nativos e as aprovações separadas para implementação, commit, push, PR, merge e deploy.

Ao retomar, reconcilie resposta, revisão e ação já executada antes de agir. Ignore duplicatas e respostas de outra demanda. Mudança de escopo ou contrato exige nova aprovação do plano. Em Run supervisionado, respeite a decisão pendente da tarefa e confira seu estado antes de prosseguir. Nunca resolva a decisão humana pela pessoa.
