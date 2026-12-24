## Do requisito ao merge

A entrega agora mostra o que foi combinado, o que já foi comprovado e o que falta para o PR entrar.

### Critérios com escudo

A especificação numera requisitos e critérios. Cada critério ganha um escudo na lista, na entrega e na especificação. Ele enche até a metade com o código pronto e se completa quando o QA o comprova. Se o código mudar depois, o critério volta a ser provado.

### Dúvidas com botões

Uma dúvida que muda o resultado aparece no topo da especificação. A resposta vira um critério em uma nova versão, e a aprovação é liberada em seguida. **Documentos** abre em uma aba central.

### Revisão por requisito

Em **Code review**, escolha **Requisitos** para ver os arquivos pelo critério que atendem. Os que o Developer não ligou a nenhum critério ficam em **Sem requisito**, com a opção de pedir para desfazer.

### Depois do PR

A entrega continua no Fluxo até o merge, com comentários, verificações e conflitos quando o provedor permite ler. O merge é detectado pelo Git em qualquer um. **Corrigir** mostra o texto completo dos pedidos, deixa você escolher o que enviar e atualiza o mesmo PR. O texto chega ao Developer marcado como de terceiros. O Legion não responde comentários nem faz merge.

### Pareceres e contexto

QA, Reviewer e Design gravam o próprio veredito, e um veto não vira aprovação no caminho. Skills grandes deixam de ocupar o briefing e são lidas só quando a etapa precisa.

### Como atualizar

Atualize o plugin e reative o orquestrador em **Equipe** para ele receber a orientação nova. Entregas abertas e especificações sem números continuam como antes. No GitHub, criar e ler o PR usa a CLI `gh` autenticada. Nos outros provedores, você cria o PR na página que o Legion abre. As telas e o ciclo foram testados com dados simulados; a leitura do PR foi conferida em um PR real, e a correção depois do PR ainda não.
