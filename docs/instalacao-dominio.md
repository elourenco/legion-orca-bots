# Ativação do orquestrador de um domínio

Em **Equipe → (equipe) → Ativação**, vincule o cadastro individual e escolha **Ativar orquestrador**. Mantenha o bot ocioso. O worker confirma o cadastro, as sessões, a revisão e os arquivos. A identidade inicial padrão do Orca só é substituída quando coincide byte a byte com o modelo do cadastro novo. Alterações manuais e transferências exigem revisão: com o bot já em uso, a Ativação mostra **O bot já está em uso**, lista os arquivos que serão substituídos e só oferece **Substituir e ativar** depois que você marca a confirmação. O conteúdo atual vai para o backup. Se a prévia mudar antes de gravar, a nova aparece para revisão. **Ativar depois** mantém o vínculo sem instalar.

Quando aparecer **Ativação verificada**, abra uma conversa nova. O indicador confirma os quatro arquivos e o registro local. Provedor, modelo e MCP de documentos têm diagnóstico separado. A ativação não muda os servidores MCP. Editar perfis, MCPs ou rotas não pede nova ativação: ela só volta a ficar pendente quando mudam as instruções do orquestrador ou a skill.

Se a resposta se perder, clique em **Conferir prévia**. Se houver uma operação interrompida, use **Retomar ativação** na mesma revisão. Novas divergências bloqueiam a retomada. Preserve o backup indicado em `~/.orca/legion-activation.pending` e compare os arquivos com `mudancas.json` e `deslocados/aplicacao` antes de qualquer restauração manual. Se o registro for recuperado, confira a prévia novamente. Não remova uma pendência sem reconciliar os arquivos e o registro.

## Instalação offline e revisão manual

Use **Conferir prévia → Preparar instalador** para comparar o conteúdo e decidir sobre conflitos.

1. Baixe `legion.pyz`. Para comparar o conteúdo em uma pasta nova, execute `python3 legion.pyz --extrair ./revisao-legion`.
2. Feche o Orca e execute `python3 legion.pyz` no macOS ou Linux com Python 3.9 ou superior. Revise as mensagens de conflito e confirme a gravação com `APLICAR`. Se o pacote detectar um vínculo anterior, a transferência exige confirmação explícita.
3. Abra o Orca e inicie uma conversa nova no cadastro vinculado. A SOUL.md aponta para o coordenador da instalação local do plugin e para o domínio. A skill `legion-domain` acompanha a identidade. Para executar o coordenador no terminal, use Node.js com suporte a `node:sqlite`.

O instalador confere a identidade do cadastro e as versões dos arquivos novamente antes de gravar. O backup fica em `~/.orca/legion-backup-*`. As informações de recuperação ficam em `mudancas.json` no mesmo diretório. A aplicação do domínio exige confirmar todos os arquivos divergentes para manter SOUL.md e skill de coordenação na mesma versão.

Quando a prévia estiver aprovada para execução por terminal, `python3 legion.pyz --aplicar HASH` usa a mesma verificação. Passe `--substituir CAMINHO` para cada arquivo divergente que você confirmou e `--reatribuir` se a prévia identificar outro vínculo. Use esses comandos com o Orca fechado. Se a prévia mudou desde a confirmação, compare a nova versão antes de tentar novamente.

As próximas edições de perfis e skills são salvas no domínio no painel. Refaça a ativação se mudar o cadastro do orquestrador ou se precisar atualizar sua SOUL.md ou o caminho do coordenador depois de mover a instalação do plugin. A identidade aponta para a instalação local que gerou o pacote e o estado de execução fica no banco local do Legion.
