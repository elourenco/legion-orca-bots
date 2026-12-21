## Idiomas do Orca, todos os agentes, bot em uso e exclusão de equipe

O Legion agora segue o idioma do Orca nos mesmos 11 idiomas: English, 中文（简体）, 繁體中文（台灣）, 한국어, 日本語, Español, Français, Português (Brasil), Русский, Türkçe e Deutsch. Isso vale para o painel inteiro, as mensagens do worker, a barra de status e os cartões do chat. O que o Legion escreve para os bots, os commits e os PRs continua em português.

### Todos os agentes do Orca

Perfis e orquestradores aceitam qualquer agente que o Orca saiba iniciar, como Grok, OpenCode, Copilot e Cursor, além de Claude, Codex e Antigravity. O editor lista primeiro os agentes instalados no computador. Um bot com outro agente não aparece mais como "sem suporte no Legion". O modelo só é obrigatório para Claude, Codex e Antigravity.

### Assumir um bot que já está em uso

Quando o bot escolhido já tem SOUL.md, skill própria ou outro vínculo, o setup e a Ativação mostram **O bot já está em uso**, com os arquivos que serão substituídos. Depois de marcar a confirmação, **Substituir e ativar** grava com backup em `~/.orca`, sem precisar do instalador por terminal. Se a prévia mudar antes de gravar, a nova aparece para revisão.

### Excluir equipe

**Equipe → Excluir equipe** remove a equipe depois que você digita o nome dela. A exclusão é recusada com entregas em andamento ou sessões reservadas. O bot fica livre para outra equipe; o histórico continua no banco local.

### Como atualizar

Atualize o plugin pelo Orca e abra o painel uma vez: ele passa a usar o idioma do Orca e guarda esse idioma para o worker e os cartões do chat. Para trocar de idioma, mude em **Configurações → Idioma** no Orca e reabra o painel. Um bot que antes era recusado por usar outro agente agora aparece no setup. Para usar um bot que já coordena outra equipe, exclua essa equipe primeiro. A interface foi conferida em Chromium com dados simulados, em português, inglês, alemão e russo; não foi testada no Orca com contas reais.
