#!/usr/bin/env bash
# Prints a tree SHA of the current working tree without touching the real index or creating commits.
set -e
cd "$(git rev-parse --show-toplevel)"
export GIT_INDEX_FILE="$(git rev-parse --git-dir)/sdd-snap-index"
cp "$(git rev-parse --git-dir)/index" "$GIT_INDEX_FILE"
git add -A -- backend frontend README.md 2>/dev/null
git write-tree
rm -f "$GIT_INDEX_FILE"
