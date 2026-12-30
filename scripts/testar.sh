#!/usr/bin/env bash
# Roda os testes do projeto. O CI chama este mesmo script.
#   bash scripts/testar.sh          testes rápidos, sem navegador
#   bash scripts/testar.sh --tela   testes de tela, com Playwright
#   bash scripts/testar.sh --tudo   os dois
set -euo pipefail
cd "$(dirname "$0")/.."

rapidos() {
  node --test scripts/*.test.mjs
  python3 scripts/testar-plugin.py
  python3 scripts/testar-catalogo.py
  python3 scripts/testar-painel.py
  python3 scripts/testar-git-skill.py
  bash scripts/testar-release.sh
}

tela() {
  # O projeto não tem dependências: o Playwright vem de fora, por PLAYWRIGHT_MODULE.
  if ! node -e 'require(process.env.PLAYWRIGHT_MODULE || "playwright")' 2>/dev/null; then
    echo "Playwright não encontrado. Defina PLAYWRIGHT_MODULE e, para um navegador já instalado," >&2
    echo "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH. Veja docs/publicacao.md." >&2
    exit 2
  fi
  # Roda todos, mesmo com falha, para uma execução mostrar todas as telas que quebraram.
  local script falhas=()
  for script in scripts/testar-*.mjs; do
    echo "== $script"
    node "$script" || falhas+=("$script")
  done
  if ((${#falhas[@]})); then
    echo "Falharam: ${falhas[*]}" >&2
    exit 1
  fi
}

case "${1:-}" in
  "") rapidos ;;
  --tela) tela ;;
  --tudo) rapidos; tela ;;
  *) echo "Uso: bash scripts/testar.sh [--tela|--tudo]" >&2; exit 2 ;;
esac
