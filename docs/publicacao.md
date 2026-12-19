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

Para uma versão principal, use `bash scripts/versao.sh --preparar origin/main --major`. O comando incrementa a versão principal e zera os demais componentes.

Adicione `releases/<assunto>.md` com nome único, título, resumo e orientação de atualização. Use [a nota de comunicação](../releases/legion-communication.md) como exemplo. Explique o efeito para quem instala, o que precisa revisar na ativação e os limites da validação. Preserve as notas anteriores.

## Validar o pacote

```sh
python3 scripts/pacote.py v0.0.0
bash scripts/testar-release.sh
node --test scripts/*.test.mjs
python3 scripts/testar-plugin.py
orca plugin check . --json
```

O gerador usa arquivos rastreados na revisão Git empacotada. Para verificar o conjunto de notas do PR após o commit, execute `python3 scripts/pacote.py v0.0.0 --base "$(git merge-base origin/main HEAD)"` e confira `dist/notas.md`. Use Node.js com `node:sqlite` e Python 3.9 ou posterior.

Os testes locais exercitam contratos, permissões, migração, estados e instalação em registros descartáveis. As [provas do Orca isolado](orca-isolado.md) e dos [provedores com relay sintético](provedores.md#homologação) cobrem outra camada. Registre o que foi executado, a versão do Orca e os limites da evidência. Validação de pacote ou de fixture não comprova operação com conta, modelo, workspace ou conector real.

### Captura do painel

Abra o estado que pretende verificar antes de usar `orca plugin shot`. Em **Fluxo**, espere a lista ou a execução renderizar. Em **Equipe**, confirme o domínio, os controles esperados e a aba selecionada. Compare os estados relevantes em largura estreita e na visão ampliada. A resposta `settled: true` do Orca pode chegar antes de a interface trocar o carregamento pelo conteúdo.

## Publicação automática

O [workflow do GitHub Actions](../.github/workflows/orca.yml) testa o ZIP em PRs para a `main` e em pushes nessa branch. Após validar o pacote de um push, confirma se o SHA corresponde ao merge de um PR. Um push direto termina após a validação.

O job **Publicar versão** usa o SHA testado, confere o incremento de patch ou de versão principal, cria a tag e envia o ZIP e o SHA-256. Em falha de envio, reexecute o job no mesmo evento. Ele reaproveita o rascunho da mesma revisão. Para corrigir uma versão já publicada, prepare um novo patch.

## Publicar no catálogo comunitário

O Orca busca a tag estável mais recente. Para que duas entregas próximas não pulem uma versão, a pipeline do Legion consulta o [registro imutável do catálogo](https://github.com/stablyai/orca-community-plugins/blob/main/releases.lock.json) antes de criar outra tag. A espera ocorre fora da fila de publicação. O workflow confere também a visibilidade pública, a licença, o tópico e a identidade do repositório.

Depois da release, um job de leitura confirma a versão nova contra o SHA exato do merge. Cada conferência aguarda até uma hora. O intervalo começa em dois minutos e passa a cinco minutos após os primeiros 15 minutos. A espera ocupa um runner do GitHub Actions. Uma colisão de identidade ou SHA interrompe a conferência. Se a versão anterior estiver pendente, a publicação no GitHub aguarda. Se o tempo esgotar depois de publicar, a release continua disponível no GitHub. Confira o status no Orca e reexecute os jobs com falha no mesmo evento, sem mover tags.

Use `python3 scripts/catalogo.py v0.1.15` para verificar uma tag local com a CLI do GitHub autenticada. A confirmação registra a inclusão daquela versão, sem garantir atualização simultânea de todos os clientes. A automação vale para releases do fluxo de merge na main. Tags manuais fora desse processo podem ser puladas.

Mantenha `orca-plugin.json` na raiz, o ID `legion` estável, licença e créditos, imagens sem dados privados e artefatos de release fora da árvore fonte. No commit final, confira também `orca plugin release-entry . --json`. O tópico de repositório `orca-plugin` e as [regras de inclusão](https://orca.dev/plugins/add) orientam a descoberta. Acompanhe [a listagem do Legion](https://orca.dev/plugins/elourenco/legion-orca-bots) depois da indexação.
