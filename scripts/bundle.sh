#!/bin/sh
# The few files needed to host the app from the published image, without its
# source. Attached to each release (.github/workflows/release.yml).
#
#   ./scripts/bundle.sh kanban-selfhost.tar.gz
set -eu
case $1 in /*) out=$1 ;; *) out=$PWD/$1 ;; esac
cd "$(dirname "$0")/.."
tar -czf "$out" LICENSE docker-compose.yml docker-compose.selfhost.yml docker-compose.image.yml \
  docker-compose.caddy.yml scripts/setup.sh scripts/restore-test.sh
