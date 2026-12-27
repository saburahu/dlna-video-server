#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH=/usr/bin:/bin
unset NODE_OPTIONS NODE_PATH
exec ./node --input-type=module -e "try {await (await import('./start.mjs')).launch({local:process.argv.includes('--local')})} catch(e){console.error(e.code==='EADDRINUSE'?'ポートが使用中です。ほかのサーバーを確認してください。':e.message);process.exitCode=1}" -- launcher "$@"
