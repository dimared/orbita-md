#!/bin/sh
cd "$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo 'Для запуска OrbitaMD установите Node.js 22.12 или новее.'
  exit 1
fi
exec node server/index.mjs --launcher
