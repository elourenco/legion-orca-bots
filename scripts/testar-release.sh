#!/usr/bin/env bash
# Exercita a publicação em um repositório descartável, com o gh simulado.
set -euo pipefail
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
mkdir "$sandbox/scripts" "$sandbox/dist"
cp scripts/{versao,publicar}.sh "$sandbox/scripts/"
cd "$sandbox"
git init -q -b main
git config user.name Test
git config user.email test@example.org
git commit -qm initial --allow-empty
git tag -a v0.1.0 -m initial
[[ "$(bash scripts/versao.sh)" == v0.1.0 ]]
git commit -qm merge --allow-empty
[[ "$(bash scripts/versao.sh)" == v0.1.1 ]]
git tag v0.1.9 HEAD^
git tag v0.1.10 HEAD^
git tag v1.0.0-rc.1
[[ "$(bash scripts/versao.sh)" == v0.1.11 ]]

export GITHUB_REPOSITORY=example/test PR_NUMBER=10
export PATH="$sandbox:$PATH"
cat > gh <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1 $2" in
  'api --paginate') cat state ;;
  'api --method') echo tag >> calls; git tag v0.1.11 ;;
  'api repos/example/test/commits/v0.1.11') git rev-parse v0.1.11 ;;
  'release create') echo create >> calls; echo draft > state ;;
  'release upload') echo upload >> calls; [[ ! -e fail-upload ]] ;;
  'release edit') echo publish >> calls; echo published > state ;;
  *) exit 2 ;;
esac
MOCK
chmod +x gh
(
  cd dist
  echo test > legion-orca-bots-v0.1.11.zip
  sha256sum legion-orca-bots-v0.1.11.zip > legion-orca-bots-v0.1.11.zip.sha256
  echo test > notas.md
)

# Consulta com erro não equivale a uma release ausente.
if bash scripts/publicar.sh v0.1.11 2>/dev/null; then exit 1; fi
[[ ! -e calls ]]
touch state fail-upload
if bash scripts/publicar.sh v0.1.11; then exit 1; fi
[[ "$(cat state)" == draft ]]
rm fail-upload
bash scripts/publicar.sh v0.1.11
bash scripts/publicar.sh v0.1.11
[[ "$(cat calls)" == $'tag\ncreate\nupload\nupload\npublish' ]]
echo "Versão, falha de consulta, recuperação de upload e reexecução verificadas."
