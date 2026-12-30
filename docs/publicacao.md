# Publicação de versões

[Legion](../README.md) · [Plugin](plugin.md) · [Instalação offline](instalacao.md)

## Preparar o PR

Execute os comandos na raiz do clone Git. Atualize a referência da base e prepare o patch no [manifesto](../orca-plugin.json). Se outro PR entrar antes, atualize a base e repita a preparação.

```sh
git fetch origin main --tags
bash scripts/versao.sh --preparar origin/main
orca plugin validate . --json
orca plugin inspect . --json
```

Para uma versão secundária, com recurso novo e sem quebra, acrescente `--minor`: 1.0.17 passa a 1.1.0. Para uma versão principal, use `--major`. O comando incrementa o componente escolhido e zera os seguintes. A CI aceita só a próxima correção, secundária ou principal, sem pular números.

Adicione `releases/<assunto>.md` com nome único, título, resumo e orientação de atualização. Use [a nota de comunicação](../releases/legion-communication.md) como exemplo. Explique o efeito para quem instala, o que precisa revisar na ativação e os limites da validação. Preserve as notas anteriores.

## Validar o pacote

```sh
python3 scripts/pacote.py v0.0.0
bash scripts/testar.sh
orca plugin check . --json
```

`scripts/testar.sh` roda os testes sem navegador. Quando a interface mudar, rode também os testes de tela. O projeto não tem dependências, então informe um Playwright instalado fora dele:

```sh
PLAYWRIGHT_MODULE=/caminho/para/playwright \
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/caminho/para/chrome-headless-shell \
bash scripts/testar.sh --tela
```

`--tudo` roda os dois conjuntos.

O gerador usa arquivos rastreados na revisão Git empacotada. Para verificar o conjunto de notas do PR após o commit, execute `python3 scripts/pacote.py v0.0.0 --base "$(git merge-base origin/main HEAD)"` e confira `dist/notas.md`. Use Node.js com `node:sqlite` e Python 3.9 ou posterior.

Os testes locais exercitam contratos, permissões, migração, estados e instalação em registros descartáveis. O [início dos especialistas](provedores.md#testes) é conferido com um Orca simulado. Registre o que foi executado, a versão do Orca e os limites da evidência. Validação de pacote ou de fixture não comprova operação com conta, modelo, workspace ou conector real.

### Captura do painel

Abra o estado que pretende verificar antes de usar `orca plugin shot`. Em **Fluxo**, espere a lista ou a execução renderizar. Em **Equipe**, confirme o domínio, os controles esperados e a aba selecionada. Compare os estados relevantes em largura estreita e na visão ampliada. A resposta `settled: true` do Orca pode chegar antes de a interface trocar o carregamento pelo conteúdo.

### Imagens do catálogo e do README

Quando a interface mudar, regrave a capa e as seis telas declaradas em `orca-plugin.json`. O README usa as mesmas telas e mais cinco, em `docs/assets/`. O script abre o painel real em um navegador, com uma equipe fictícia e sem acessar o Orca, e põe cada captura ao lado da frase que a explica:

```sh
PLAYWRIGHT_MODULE=/caminho/para/playwright \
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/caminho/para/chrome-headless-shell \
node scripts/capturar-catalogo.mjs
```

Informe uma pasta como argumento para conferir as imagens antes de substituir as de `plugin/`. O catálogo aceita uma capa 16:10 de pelo menos 800 × 500 e até seis telas de pelo menos 1280 × 800.

## Publicação automática

O [workflow do GitHub Actions](../.github/workflows/orca.yml) testa o ZIP em PRs para a `main` e em pushes nessa branch. Após validar o pacote de um push, confirma se o SHA corresponde ao merge de um PR. Um push direto termina após a validação. O job **Testar telas** instala o Playwright em versão fixa e roda `bash scripts/testar.sh --tela`. A publicação depende dos dois jobs.

O job **Publicar versão** usa o SHA testado, confere o incremento de correção, de versão secundária ou de versão principal, cria a tag e envia o ZIP e o SHA-256. Em falha de envio, reexecute o job no mesmo evento. Ele reaproveita o rascunho da mesma revisão. Para corrigir uma versão já publicada, prepare um novo patch.

## Publicar no catálogo comunitário

O Orca busca a tag estável mais recente e inspeciona a árvore inteira. A validação do pacote recusa binários detectados pelo Git fora dos PNGs em `plugin/` e `docs/assets/`. Guarde fixtures em texto e reconstrua o SQLite durante os testes.

A fila **Publicar versão** serializa a consulta e a criação da tag. A cada execução, a pipeline consulta uma vez o [registro imutável](https://github.com/stablyai/orca-community-plugins/blob/main/releases.lock.json) e, se necessário, o [status do repositório](https://github.com/stablyai/orca-community-plugins/blob/main/status.json). Não há espera em loop nem agendamento.

- **Sem tag anterior ou com indexação pendente**. A execução termina com aviso e pula a publicação. Resolva primeiro o push mais antigo pendente. Quando o Orca confirmar a tag anterior, use **Re-run all jobs** no push seguinte. Repita na ordem dos merges. O aviso pode acompanhar uma execução verde.
- **Rejeição explícita da tag anterior**. Corrija a causa em um novo PR. A rejeição correspondente libera o patch corretivo. Um status de outra tag não libera a fila. Para a base do PR #21, a recuperação consulta a última tag real porque os PRs #20 e #21 terminaram sem publicação. Não reexecute os workflows antigos desses PRs.
- **Depois de publicar**. Uma consulta imediata pode indicar que a nova tag ainda aguarda indexação. A release já está no GitHub. A próxima publicação verifica a confirmação novamente. A reexecução no mesmo SHA preserva a tag e retoma um rascunho, se houver.
- **Erro de API, conflito de identidade, SHA ou hash inválido**. A execução falha. Verifique a causa antes de reexecutar. Preserve as tags existentes.

Use `python3 scripts/catalogo.py v0.1.15` para verificar uma tag local com a CLI do GitHub autenticada. A confirmação registra a inclusão daquela versão, sem garantir atualização simultânea de todos os clientes. A automação vale para releases do fluxo de merge na main. Tags manuais fora desse processo podem ser puladas.

Mantenha `orca-plugin.json` na raiz, o ID `legion` estável, licença e créditos, imagens sem dados privados e artefatos de release fora da árvore fonte. No commit final, confira também `orca plugin release-entry . --json`. O tópico de repositório `orca-plugin` e as [regras de inclusão](https://orca.dev/plugins/add) orientam a descoberta. Acompanhe [a listagem do Legion](https://orca.dev/plugins/elourenco/legion-orca-bots) depois da indexação.
