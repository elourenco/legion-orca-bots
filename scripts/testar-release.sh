#!/usr/bin/env bash
# Exercita a publicação em um repositório descartável, com o gh simulado.
set -euo pipefail
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
mkdir "$sandbox/scripts" "$sandbox/dist"
cp scripts/{versao.sh,publicar.sh,pacote.py,notas.md} "$sandbox/scripts/"
cd "$sandbox"
git init -q -b main
git config user.name Test
git config user.email test@example.org
git add scripts
git commit -qm initial
git tag -a v0.1.0 -m initial
[[ "$(bash scripts/versao.sh)" == v0.1.0 ]]
mkdir releases
printf '## Nova opção\n\nEscolha no chat.\n\n### Como atualizar\n\nAbra outra conversa.\n' > releases/chat.md
git add releases
git commit -qm merge
[[ "$(bash scripts/versao.sh)" == v0.1.1 ]]
git tag v0.1.9 HEAD^
git tag v0.1.10 HEAD^
git tag v1.0.0-rc.1
[[ "$(bash scripts/versao.sh)" == v0.1.11 ]]
[[ "$(bash scripts/versao.sh --anterior)" == v0.1.10 ]]

export GITHUB_REPOSITORY=example/test PR_NUMBER=10
export PATH="$sandbox:$PATH"
cat > gh <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1 $2" in
  'api --paginate') cat state ;;
  'api --method') echo tag >> calls; git tag v0.1.11 ;;
  'api repos/example/test/commits/v0.1.11') git rev-parse v0.1.11 ;;
  'release create') echo create >> calls; cp "${!#}" draft.md; echo draft > state ;;
  'release upload') echo upload >> calls; [[ ! -e fail-upload ]] ;;
  'release edit') echo publish >> calls; cmp draft.md "${!#}"; echo published > state ;;
  *) exit 2 ;;
esac
MOCK
chmod +x gh
(
  cd dist
  echo test > legion-orca-bots-v0.1.11.zip
  sha256sum legion-orca-bots-v0.1.11.zip > legion-orca-bots-v0.1.11.zip.sha256
)

# As notas e o rodapé precisam vir do commit empacotado, mesmo com edições locais.
echo local > releases/chat.md
echo local > scripts/notas.md
python3 - <<'PY'
from pathlib import Path
from scripts.pacote import release_notes

digest = Path("dist/legion-orca-bots-v0.1.11.zip.sha256").read_text().split()[0]
notes = release_notes("HEAD", "HEAD^", "v0.1.11", digest)
assert notes.startswith("## Nova opção\n")
assert "https://github.com/example/test/releases/download/v0.1.11/legion-orca-bots-v0.1.11.zip.sha256" in notes
assert digest in notes and "@TAG@" not in notes and "@SHA256@" not in notes
Path("dist/notas.md").write_text(notes)
try:
    release_notes("HEAD", "HEAD", "v0.1.11", digest)
except ValueError:
    pass
else:
    raise AssertionError("A nota anterior foi reutilizada sem alteração.")
PY

# Consulta com erro não equivale a uma release ausente.
if bash scripts/publicar.sh v0.1.11 2>/dev/null; then exit 1; fi
[[ ! -e calls ]]
touch state fail-upload
if bash scripts/publicar.sh v0.1.11; then exit 1; fi
[[ "$(cat state)" == draft ]]
grep -Fq '[Comparar com v0.1.10](https://github.com/example/test/compare/v0.1.10...v0.1.11) · [PR #10](https://github.com/example/test/pull/10)' draft.md
rm fail-upload
bash scripts/publicar.sh v0.1.11
bash scripts/publicar.sh v0.1.11
[[ "$(cat calls)" == $'tag\ncreate\nupload\nupload\npublish' ]]
echo "Versão, notas, falha de consulta, recuperação de upload e reexecução verificadas."

printf '## Sem orientação\n\nResumo.\n' > releases/incompleta.md
git add releases/incompleta.md
git commit -qm incompleta
python3 - <<'PY'
from scripts.pacote import release_notes

for base, expected in [("HEAD^", "Como atualizar"), ("HEAD^^", "única nota")]:
    try:
        release_notes("HEAD", base, "v0.1.12", "0" * 64)
    except ValueError as error:
        assert expected in str(error), error
    else:
        raise AssertionError(f"Nota inválida aceita para {base}")
PY
