#!/usr/bin/env bash
set -euo pipefail

# A tag pode existir mesmo se a publicação anterior foi interrompida.
stable_tag() {
  git tag --sort=-version:refname "$@" |
    awk '/^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/ && !seen++'
}

if [[ "${1:-}" == --anterior ]]; then
  stable_tag --merged HEAD^1
  exit 0
fi

current=$(stable_tag --points-at HEAD)
if [[ -n "$current" ]]; then
  echo "$current"
else
  latest=$(stable_tag)
  latest=${latest:-v0.0.0}
  echo "${latest%.*}.$((${latest##*.} + 1))"
fi
