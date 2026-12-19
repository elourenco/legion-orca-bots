## Da seleção de projetos à revisão final e abertura de PRs

O Legion permite combinar projetos de grupos diferentes, personalizar a equipe e ativar o orquestrador pelo painel. O Fluxo acompanha etapas, decisões e consumo observado. A conversa abre documentos versionados com comentários e comparação por palavra.

A confirmação de implementação continua vinculada ao escopo revisado. Para entregas novas, escolha as branches e worktrees e revise o diff por arquivo. Autorize separadamente commit, push e criação de PRs. A entrega termina com os recibos de todos os PRs necessários, inclusive rascunhos. Em falha parcial, confira os recibos antes de retomar.

### Como atualizar

Antes de salvar uma equipe com raízes explícitas, reconcilie trabalhos pendentes e faça um backup consistente do SQLite, incluindo o WAL. Atualize o plugin e os coordenadores em conjunto. A primeira gravação nesse formato ativa o esquema v2. Voltar ao binário v1 exige restaurar uma cópia compatível e reconciliar os efeitos posteriores.

Confira o vínculo do orquestrador, os caminhos e a integração de documentos. Para publicar, valide o acesso ao repositório no GitHub e a autenticação da CLI gh. Os ensaios de publicação usaram remotos locais e respostas simuladas do GitHub.
