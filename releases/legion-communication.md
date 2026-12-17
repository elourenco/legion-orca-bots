## Respostas mais fáceis de ler e decisões no chat do Orca

Os oito perfis agora compartilham a skill `legion-communication`. Planos longos começam pela decisão e pelas pendências. Os bots separam código, comandos e resultados em blocos próprios.

- Claude e Antigravity podem apresentar escolhas múltiplas. No Codex com `request_user_input_async`, cada item recebe uma pergunta independente. Quando a sessão não oferece controles nativos, o bot aceita opções numeradas ou texto livre.
- Escolher o escopo não autoriza a execução. Se a proposta mudar, o bot pede nova aprovação para a revisão atual.

### Como atualizar

Transfira suas personalizações para o novo `config.json`, preservando a referência à skill em `config.comunicacao`. Gere uma prévia com `python3 instalar.py --gerar meus-perfis` em uma pasta nova e compare as Almas com as instaladas.

Feche o Orca, aplique os perfis com `python3 instalar.py --aplicar` e confira com `python3 instalar.py --verificar`. Abra uma conversa nova. Atualizar apenas a skill com `--skill` mantém as Almas antigas sem a regra de ativação.
