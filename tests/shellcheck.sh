#!/bin/bash
# ShellCheck over every tracked shell script: *.sh and anything with a
# bash/sh shebang. Settings are in the repo's .shellcheckrc.
set -euo pipefail
cd "$(dirname "$0")/.."

files=()
shebang='^#!.*[/[:space:]](ba)?sh([[:space:]]|$)'
while IFS= read -r -d '' f; do
  first=""
  IFS= read -r first <"$f" 2>/dev/null || true
  if [[ $f == *.sh || $first =~ $shebang ]]; then
    files+=("$f")
  fi
done < <(git ls-files -z)

shellcheck -- "${files[@]}"
