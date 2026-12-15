#!/usr/bin/env bash
set -euo pipefail

# A tag pode existir mesmo se a publicação anterior foi interrompida.
stable_tag() {
  git tag --sort=-version:refname "$@" |
    awk '/^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/ && !seen++'
}

current=$(stable_tag --points-at HEAD)
if [[ -n "$current" ]]; then
  echo "$current"
else
  latest=$(stable_tag)
  latest=${latest:-v0.0.0}
  echo "${latest%.*}.$((${latest##*.} + 1))"
fi
