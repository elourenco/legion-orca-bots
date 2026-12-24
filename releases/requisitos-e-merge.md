## Do pedido ao merge

O Fluxo acompanha a entrega inteira: o que foi combinado, o que já foi comprovado e o que falta para o PR entrar. O setup ficou mais curto, e cada entrega usa menos sessões e pede menos decisões.

### Setup e Fluxo novos

O setup começa pelo orquestrador e termina em **Começar**. O Fluxo agrupa as entregas pelo que precisa de você, mostra pedidos feitos em qualquer conversa e trabalha em vários projetos ao mesmo tempo.

### Critérios com escudo

A especificação numera requisitos e critérios. Cada escudo enche até a metade com o código pronto e se completa quando o QA comprova o critério. Se o código mudar depois, ele volta a ser provado. Uma dúvida que muda o resultado aparece no topo, com as respostas em botões.

### Provas do próprio Legion

O Legion roda os testes do projeto e confere se cada etapa mexeu só nos arquivos combinados. QA, Reviewer e Design gravam o próprio veredito, e um veto não vira aprovação no caminho.

### Publicação e PR

**Publicar** cria os commits, envia a branch e abre os PRs com uma autorização. O passo a passo continua disponível. A entrega segue no Fluxo até o merge, com comentários, verificações e conflitos quando o provedor permite ler. **Corrigir** deixa você escolher os pedidos e atualiza o mesmo PR. O Legion não responde comentários nem faz merge.

### Consultas

A resposta aparece em primeiro lugar, separada em seções. Um problema encontrado pode virar uma entrega com o formulário já preenchido.

### Como atualizar

Atualize o plugin e toque em **Atualizar o orquestrador** no Fluxo quando nenhuma entrega estiver em andamento. Entregas abertas e especificações sem números continuam como antes. Uma etapa que ficou aberta desde a v1.0.4 falha com o motivo e pode ser repetida. No GitHub, criar e ler o PR usa a CLI `gh` autenticada. Nos outros provedores, você cria o PR na página que o Legion abre.

O ciclo foi testado com dados simulados e a leitura foi conferida em um PR real. A correção de um PR aberto e os provedores além do GitHub ainda não foram usados em uma entrega real.
