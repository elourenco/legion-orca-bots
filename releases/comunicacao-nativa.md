## Planos no painel e escolhas no chat do Orca

Os oito perfis receberam uma regra para carregar `legion-communication` ao preparar uma resposta técnica, plano ou parecer e antes de pedir uma escolha. A pessoa pode fazer o pedido normalmente, sem citar a skill.

- O Orchestrator pode apresentar uma spec em um item local, com escopo, etapas e aceite. O chat fica com a decisão e o link. Sem acesso ao painel, o conteúdo permanece na conversa.
- Dúvidas pontuais usam os controles do provedor quando disponíveis. No grupo, o Codex pode pedir a resposta em texto. Decisões de uma entrega ficam no próprio item, com opções clicáveis. Uma preferência não autoriza a execução.

### Como atualizar

Preserve suas personalizações e copie a nova regra de `config.comunicacao` para a configuração do grupo. Gere uma prévia com `python3 instalar.py --gerar meus-perfis` em uma pasta nova. Confira as Almas e as skills antes de aplicar.

Feche o Orca, execute `python3 instalar.py --aplicar` e depois `python3 instalar.py --verificar`. Abra novas conversas. Usar apenas `--skill legion-communication` mantém a regra anterior nas Almas.
