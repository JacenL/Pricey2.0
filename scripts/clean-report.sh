#!/usr/bin/env bash
# Usage: scripts/clean-report.sh WORK_FOLDER < report > public-report
# Review reports are posted in public. This takes out folder names from the owner's Mac.
# It replaces exact folder names only, so it cannot damage the text around them.
set -euo pipefail
work="${1:?Usage: clean-report.sh WORK_FOLDER}"
exact() { printf '%s' "$1" | sed -e 's/[][\.*^$]/\\&/g'; }
w=$(exact "$work")
h=$(exact "$HOME")
sed -e 's#file://##g' \
  -e "s#/private$w#$w#g" -e "s#$w/review/##g" -e "s#$w/review#this folder#g" -e "s#$w#the work folder#g" \
  -e "s#$h#~#g"
