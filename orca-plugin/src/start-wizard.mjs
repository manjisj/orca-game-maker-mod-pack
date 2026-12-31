// Runs in an Orca terminal, started by update.ts: node start-wizard.mjs <pack> <Orca home> [mode] [more modes]. Looks at the AI tools of this computer and
// then opens the install wizard of that pack with the settings of the first mode. It installs nothing; the person reads and approves the plan in the wizard.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [pack, home, mode, ...more] = process.argv.slice(2), cli = pack && path.join(pack, 'tools', 'cli.mjs')
if (!pack || !home || !path.isAbsolute(pack) || !path.isAbsolute(home) || !fs.existsSync(cli)) {
  console.error('GMMP: 새 팩 폴더를 찾을 수 없습니다. 지금 쓰는 팩과 설치된 모드는 그대로입니다.')
  process.exit(64)
}
// the names go into a command line that a person copies, so nothing but the name of a mode passes
if ([mode, ...more].some((id) => id !== undefined && !/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(id))) {
  console.error('GMMP: 모드 이름이 올바르지 않아 마법사를 열지 않았습니다. 지금 쓰는 팩과 설치된 모드는 그대로입니다.')
  process.exit(64)
}
const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gmmp-wizard-'))), seen = path.join(temp, 'observations.json')
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' }).status ?? 70
try {
  console.log('GMMP: 이 컴퓨터의 AI 도구를 확인합니다. 1분쯤 걸릴 수 있습니다.')
  process.exitCode = run('probe', '--orca-home', home, '--out', seen)
  if (process.exitCode === 0) {
    console.log('GMMP: 설치 마법사를 엽니다. 설치는 마법사에서 내용을 확인하고 승인할 때만 됩니다.')
    if (more.length) console.log('GMMP: ' + mode + ' 모드의 설정을 먼저 엽니다. 다른 모드는 이 마법사를 마친 뒤 아래 명령으로 여세요.\n' + more.map((id) => `  node "${fileURLToPath(import.meta.url).replaceAll('\\', '/')}" "${pack}" "${home}" ${id}`).join('\n'))
    process.exitCode = run('wizard', '--orca-home', home, '--observations', seen, ...(mode ? ['--mode-id', mode] : []))
  } else console.error('GMMP: 확인을 마치지 못해 마법사를 열지 않았습니다. 지금 쓰는 팩과 설치된 모드는 그대로입니다.')
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
