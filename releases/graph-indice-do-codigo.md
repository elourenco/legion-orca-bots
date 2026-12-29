## Graph: o mapa do código da equipe

A nova aba **Graph** reúne os projetos da equipe em um índice só, feito com o CodeGraph. O bot e os especialistas passam a achar símbolos, chamadas, rotas e impacto sem varrer arquivo por arquivo. Cada projeto tem uma chave, e a fila mostra o que está sincronizando.

Projetos de fora da equipe podem entrar como **Só consulta**. A sincronização roda a cada 15 minutos, ou no intervalo que você escolher. O orquestrador também ganhou uma busca que junta as memórias aprovadas ao código sobre o mesmo assunto.

Perguntas pontuais são respondidas na conversa, sem abrir uma entrega. Para registrar no Fluxo, comece por `Consulta:`.

Os especialistas também deixaram de listar os projetos do Orca a cada plano, porque o Legion já entrega o nome, o ID e a pasta. E o consumo de duas entregas paralelas no mesmo projeto não é mais somado em uma delas. Os números já gravados não mudam.

QA e Reviewer com a permissão padrão voltam a receber a cópia congelada da revisão. Ela chegava vazia, e eles liam a branch direto. Se você definiu caminhos permitidos nesses perfis, só eles são copiados.

### Como atualizar

Atualize o plugin no Orca. Nas equipes que já existem, a aba vem com os projetos listados e **desligados**: nada é instalado nem indexado até você ligar um. Em uma equipe nova, o Resumo do setup traz o Graph ligado e você pode desligar.

A primeira chave pede a instalação do CodeGraph 1.6.7 pelo npm, cerca de 300 MB na pasta do Legion. Os seus projetos não são alterados. Depois, toque em **Atualizar o orquestrador** no Fluxo para o bot receber as instruções de consulta.

A instalação, a fila, a ferramenta no bot e a consulta de um especialista em um plano foram conferidas no Orca 1.4.324, com projetos reais no macOS.
