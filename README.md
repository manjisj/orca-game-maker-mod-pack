# Game Maker Mod Pack (GMMP) v3.8.1 for Orca

Orca에서 게임 제작을 담당자와 독립 검수자에게 나누고, 역할별 모델과 백업을 설정하는 비공식 도구입니다. 3.8.1은 동시에 진행할 카드 수의 상한을 더하고, GMMP 패널을 새로 만들어 패널에서 바로 업데이트할 수 있게 합니다. 설치 마법사는 모델이 지원하는 추론 강도만 보여 주고, 꺼 둔 스킬의 남은 바로가기를 정리합니다. 3.8.0의 설정, 세션 기록과 이전 기능은 그대로입니다.

This unofficial Orca mode pack coordinates game development across authors and independent reviewers. Version 3.8.1 adds caps on the cards that run at the same time and a rebuilt GMMP panel that can update a mode directly. The setup wizard offers only the reasoning efforts a model supports and clears leftover links to switched-off skills. The settings and session records of 3.8.0 and earlier features are unchanged.

## 설치 전 확인 · Before installation

[정식 릴리스 / Official release](https://github.com/manjisj/orca-game-maker-mod-pack/releases/tag/v3.8.1) · [버전별 설치 절차 / Tagged extraction guide](https://github.com/manjisj/orca-game-maker-mod-pack/blob/v3.8.1/README.md)

```text
manifest.json SHA-256 d86ac31d4f8dda8a2ee755ac1a28f156055b0e01bb5501cf133ef2c63fc1d350
treeSha256 731f1003aba970f5ef3f07862d4b6dada5fba518770a84f17635e48ed283e0c6
```

- 정식 릴리스가 없거나 README만 확인할 수 있으면 중단하세요. 공식 태그의 README와 같은 버전의 릴리스 본문에 적힌 두 해시가 모두 일치하는지 확인하세요. 서명이 없으며 같은 출처의 해시 일치만으로 제작자 신원을 증명할 수 없습니다.
- Stop if the published release is missing or only the README is available. Compare both hashes in the official tagged README and the matching release body. These unsigned, same-origin hashes detect differences and cannot authenticate the publisher.

정식 v3.8.1 태그와 커밋이 일치하는지 확인하세요. 초안, 시험판, main, latest 또는 내려받은 manifest.json만으로 판단하지 마세요.

Check that the stable v3.8.1 release and tag identify the same commit. Reject drafts and prereleases. Do not rely on main, latest or the downloaded manifest alone.

- 검증된 K 추출 절차와 gm3 실행은 Windows에서만 안내하고 시험합니다. Node.js 20 이상이 필요합니다. macOS와 Linux는 검증하지 않았습니다. UPDATE.md의 POSIX 명령은 Git 갱신 절차에만 해당합니다.
- The verified K extraction and gm3 procedure is documented and tested on Windows only. Node.js 20 or later is required. macOS and Linux are unverified. POSIX commands in UPDATE.md cover the Git update procedure only.

**v3.7.2부터 v3.8.0까지의 버전에서 업데이트 버튼이나 git clone으로 갱신할 때**

R은 업데이트를 받는 저장소 폴더이고 K는 검증한 새 버전 전용 폴더입니다. UPDATE.md 7단계까지 마쳐도 설치된 모드는 그대로입니다. 다시 적용하기로 했다면 정식 릴리스와 해시를 확인하고 새 K에 배포팩을 추출하세요. K로 이동한 뒤 마법사에 --mode-id gm3를 지정하고 --config는 생략하세요. 기존 설정을 자동으로 불러왔는지 확인하고 새 설치 계획을 검토한 뒤 승인하세요. R에서는 설정을 적용하지 마세요.

버전 표시는 --config 없이 연 마법사와 plan --upgrade만 3.8.1로 바꿉니다. partial-edit와 --upgrade 없는 plan --config는 저장된 버전을 그대로 두므로 gm3 배정이 GM3.config로 막힙니다. 진행 중인 gm3 작업을 모두 끝낸 뒤 새 K를 적용하세요. 배정 기록은 시작한 K에 묶여 있어 새 K에서는 GM3.journal-scope로 막힙니다.

B4.gm3-pack(배포본 검증 실패)이 뜨면 승인이 차단되고 설치 작업은 0건입니다. 저장소나 ZIP을 푼 폴더에서 바로 실행했거나 배포팩의 파일이 바뀌었는지 확인하세요. 새 K에 다시 추출하고 거기서 계획을 다시 만드세요. K를 옮기면 기존 실행 경로가 끊길 수 있으므로 핀을 직접 수정하지 마세요. K에는 .git이 없어 업데이트 버튼이 K 옆에 새 K를 만드는 절차로 이어집니다. git으로 갱신하려면 R에서 마법사를 여세요. 다른 모드도 K에서 설치하세요. 실행 경로 고정 검사는 gm3에만 적용됩니다.

**Updating from v3.7.2 through v3.8.0 with the update button or git clone**

R is the update clone. K is a new verified version folder. UPDATE.md step 7 leaves your installed mode unchanged. If you agree to reapply settings, verify the published release and hashes, extract a new K, switch to K and launch the wizard with --mode-id gm3. Omit --config to load the installed settings automatically. Confirm they loaded, review a fresh plan and approve it before installing. Never apply settings from R.

Only the wizard started without --config and plan --upgrade move the stored version to 3.8.1. partial-edit and plan --config without --upgrade keep the old value, and gm3 dispatch then stops with GM3.config. Finish active gm3 cards before applying a new K. A dispatch ledger belongs to the K that started it and stops with GM3.journal-scope under another one.

B4.gm3-pack (“배포본 검증 실패”) means pack verification failed. Approval is blocked with zero operations. A clone, ZIP root or changed pack can cause this. Extract a new K and plan again there. Moving K can break the installed launcher even if the copy still verifies. Never edit the pin. K has no .git, so its update button leads to a new K beside it. Open the wizard in R to update through Git. Use K for other mode IDs too. Only gm3 enforces the pin.

### Windows 준비와 재시도 · Windows setup and retry

README의 첫 PowerShell 블록은 사용자 폴더 아래 GMMP-Check, GMMP-Packs, GMMP-Inputs를 모두 검사한 뒤 없는 폴더만 만듭니다. 파일이나 링크가 그 자리를 차지하면 중단합니다. 표시된 R과 K를 확인하세요. 상위 경로까지 검사한 뒤 대소문자만 바로잡습니다. `redirect`는 링크, 정션 또는 예상과 다른 경로를 뜻합니다. 우회하지 말고 실제 로컬 폴더에서 다시 시작하세요.

The first PowerShell block in the README checks GMMP-Check, GMMP-Packs and GMMP-Inputs under your profile before creating only missing folders. A file or link in their place stops setup. Inspect the displayed R and K. Only spelling case is corrected after checking every ancestor. `redirect` indicates a link, junction or unexpected path. Stop and use a physical local folder.

추출이 중단되면 원인을 해결하고 정식 태그와 두 해시를 다시 대조하세요. 기존 설치, 일부만 만든 K, 검증 파일과 옆의 `gmmp-v3-3.8.1-LICENSE`는 그대로 두세요. 고지 파일이 없어도 같습니다. 새 PowerShell 창에서 R로 돌아가 첫 블록의 `$Suffix = ''`만 `$Suffix = '-retry-1'`로 바꾸고 두 블록을 순서대로 다시 실행하세요. 이미 사용한 번호라면 다음 빈 번호를 쓰세요. 새 검증 파일과 K, 고지 파일에만 접미사가 붙습니다. 검증에 성공한 새 K만 사용하고 기존 설치 경로나 핀은 바꾸지 마세요.

After an interruption fix the cause and revalidate the official tag and both hashes. Leave the installed pack, partial K, verifier and sibling `gmmp-v3-3.8.1-LICENSE` untouched, even if the notice was never written. In a fresh PowerShell window return to R, change only `$Suffix = ''` in the first block to `$Suffix = '-retry-1'` and run both blocks again in order. Choose the next unused number if needed. Only the new verifier, K and notice names change. Use the new K only after verification. Never move an installed path or edit a pin.

## 배포팩 추출 · Extract the pack

정식 태그를 받은 깨끗한 폴더 R에서 시작하세요. ZIP을 쓴다면 새 릴리스를 새 폴더에 풀고 그 안에서 manifest.json이 있는 폴더를 R로 사용하세요. R의 긴 안내문 대신 PACK-README.md가 K의 README.md가 됩니다. K에는 매니페스트와 104개 파일만 둡니다. 옆에 생성한 MIT 라이선스도 보관하세요.

Start in R, a clean copy of the official tag or a fresh source ZIP folder containing manifest.json. The manifest describes K. Its README.md comes from PACK-README.md. Keep only the manifest and its 104 files inside K, with the MIT notice alongside it.

Windows PowerShell 5.1에서 아래 블록이 만들 로컬 폴더 세 곳을 본인만 쓸 수 있는지 확인하세요. 사용자 폴더 아래 GMMP-Check는 검증 코드, GMMP-Packs는 고정 배포팩, GMMP-Inputs는 비공개 관측 자료용입니다. 세 폴더는 R, Orca 홈, 임시 폴더, build, 동기화 폴더 밖에 두세요. 링크, 재분석 지점, 공유 드라이브를 피하고 실행 중에는 폴더를 변경하지 마세요. 새 버전 경로와 검증 파일이 이미 있다면 덮어쓰지 마세요. 확인한 Node.js가 PATH에서 첫 번째인지 점검하세요.

Use Windows PowerShell 5.1. Ensure only you can write the three local folders created under your profile, GMMP-Check for the verifier, GMMP-Packs for permanent installations and GMMP-Inputs for private observations. Keep them outside R, Orca home, build, temp and synced folders. Use physical directories without links, reparse points or shared drives. Avoid concurrent edits. Never reuse an existing verifier or destination. Verify the first Node executable on PATH before proceeding.

아래 코드를 검토한 뒤 첫 번째 PowerShell 블록으로 README에서 추출하세요. 줄바꿈을 LF로 통일하고 BOM 없는 UTF-8로 저장한 파일의 SHA-256을 확인합니다. 실패하면 중단하고 원본을 확인하세요. 다음 단계는 검증에 성공한 같은 창에서만 진행하세요.

Review the code below. The first PowerShell block reads it from README, normalizes line endings to LF and checks the SHA-256 of the UTF-8 file without BOM. Stop on any failure. Continue only in the same verified shell.

```js
'use strict';
const fs = require('node:fs'), p = require('node:path');
const sha = b => require('node:crypto').createHash('sha256').update(b).digest('hex');
function need(ok, why) { if (!ok) throw Error(why); }
function exact(x, keys) { need(Object.keys(x).join(',') === keys, 'keys'); }
function local(x) {
  need(p.isAbsolute(x) && x === p.resolve(x) && !/^[\\/]{2}|[\x00-\x1f]/.test(x), 'path');
  const tail = x.slice(p.parse(x).root.length);
  need(!tail.includes(':') && !tail.split(p.sep).some(s => /[. ]$/.test(s)), 'alias');
}
function safe(x, file = false) {
  local(x);
  if (p.dirname(x) !== x) safe(p.dirname(x));
  const s = fs.lstatSync(x);
  need(!s.isSymbolicLink() && fs.realpathSync.native(x) === x, 'redirect');
  need(file ? s.isFile() && s.nlink === 1 : s.isDirectory(), 'type');
}
function read(x) { safe(x, true); return fs.readFileSync(x); }
function name(n) {
  need(typeof n === 'string' && n.split('/').every(x =>
    /^[a-z0-9_-][a-z0-9._-]*$/i.test(x) && !x.endsWith('.') &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(x)), 'name');
}
function extract(R, K, digest, tree, status) {
  local(K); safe(R); safe(p.dirname(K));
  const rel = p.relative(R, K);
  need(rel && (rel.startsWith('..'+p.sep) || p.isAbsolute(rel)), 'overlap');
  const raw = read(p.join(R, 'manifest.json'));
  need(sha(raw) === digest, 'manifest');
  if (status === 'ACCEPTED release')
    need(!process.env.GMMP_CANDIDATE_MODE && !/(^|[\\/])build[\\/]/i.test(K), 'location');
  const m = JSON.parse(raw);
  exact(m, 'tool,version,status,fileCount,treeSha256,files');
  need(m.tool === 'gmmp-v3' && m.version === '3.8.1' && m.status === status &&
    m.fileCount === 104 && Array.isArray(m.files) && m.files.length === 104, 'identity');
  const contents = new Map(), seen = new Set();
  let last = '', rows = '';
  for (const f of m.files) {
    exact(f, 'path,sha256,bytes'); name(f.path);
    need(f.path > last && !seen.has(f.path.toLowerCase()), 'order');
    last = f.path; seen.add(last.toLowerCase());
    const b = read(p.join(R, last === 'README.md' ? 'PACK-README.md' : last));
    need(b.length === f.bytes && sha(b) === f.sha256, 'content');
    contents.set(last, b); rows += last + '\0' + f.sha256 + '\n';
  }
  need(sha(rows) === tree && m.treeSha256 === tree, 'tree');
  contents.set('manifest.json', raw);
  const license = read(p.join(R, 'LICENSE'));
  need(sha(license) === '1630b0d1ab480ad397df39b26696426febf3d72854ab5d8d7bc7e768d5896c7d', 'license');
  const notice = p.join(p.dirname(K), p.basename(K) + '-LICENSE');
  need(!fs.existsSync(notice), 'notice');
  safe(p.dirname(K)); fs.mkdirSync(K); safe(K);
  const dirs = new Set([K]);
  for (const [n,b] of contents) {
    let d = K;
    for (const part of n.split('/').slice(0,-1)) {
      safe(d); d = p.join(d,part);
      if (!dirs.has(d)) { fs.mkdirSync(d); dirs.add(d); }
    }
    safe(d); fs.writeFileSync(p.join(K,n), b, {flag:'wx'});
  }
  safe(p.dirname(K)); fs.writeFileSync(notice, license, {flag:'wx'});
  need(read(notice).equals(license), 'notice bytes');
  function walk(d) {
    safe(d); need(dirs.delete(d), 'extra directory');
    for (const entry of fs.readdirSync(d)) {
      const x = p.join(d,entry), n = p.relative(K,x).split(p.sep).join('/');
      if (fs.lstatSync(x).isDirectory()) walk(x);
      else {
        need(contents.has(n) && read(x).equals(contents.get(n)), 'output');
        contents.delete(n);
      }
    }
  }
  walk(K); need(!dirs.size && !contents.size, 'missing');
  return {root:K,manifest:digest,tree};
}
const M = 'd86ac31d4f8dda8a2ee755ac1a28f156055b0e01bb5501cf133ef2c63fc1d350';
const T = '731f1003aba970f5ef3f07862d4b6dada5fba518770a84f17635e48ed283e0c6';
const [R,K,m,t] = process.argv.slice(2);
need(process.argv.length === 6 && m === M && t === T, 'release arguments');
console.log(JSON.stringify(extract(R,K,M,T,'ACCEPTED release')));
```

```powershell
. {
$ErrorActionPreference = 'Stop'
$GmmpPrepared = $false
$Suffix = ''
if ($Suffix -cnotmatch '\A(?:-retry-[1-9][0-9]{0,5})?\z') { throw 'Retry number' }
if ($env:NODE_OPTIONS -or $env:NODE_PATH -or $env:GMMP_CANDIDATE_MODE) { throw 'Use a clean shell' }
$Node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Get-GmmpPhysicalDirectory([string]$Dir) {
    if ($Dir -notmatch '^[a-zA-Z]:\\' -or $Dir.Substring(2).Contains(':') -or
        [IO.Path]::GetFullPath($Dir) -cne $Dir -or
        [IO.DriveInfo]::new($Dir.Substring(0,3)).DriveType -ne 'Fixed') { throw 'redirect' }
    $Part = $Dir
    while ($Part) {
        $Attrs = [IO.File]::GetAttributes($Part)
        if (($Attrs -band [IO.FileAttributes]::ReparsePoint) -or
            !($Attrs -band [IO.FileAttributes]::Directory)) { throw 'redirect' }
        $Part = [IO.Path]::GetDirectoryName($Part)
    }
    $Result = & "$Node" -e "console.log(JSON.stringify(require('node:fs').realpathSync.native(process.argv[1])))" "$Dir"
    if ($LASTEXITCODE -ne 0 -or @($Result).Count -ne 1) { throw 'redirect' }
    $Physical = $Result | ConvertFrom-Json
    if (![string]::Equals($Physical,$Dir,[StringComparison]::OrdinalIgnoreCase)) { throw 'redirect' }
    return $Physical
}
function Test-GmmpEntry([string]$Dir,[string]$Leaf) {
    return [IO.Directory]::GetFileSystemEntries($Dir,$Leaf).Length -gt 0
}
$R = Get-GmmpPhysicalDirectory (Get-Location).ProviderPath
$UserRoot = Get-GmmpPhysicalDirectory $env:USERPROFILE
$Parents = @{}
$Names = @('GMMP-Check','GMMP-Packs','GMMP-Inputs')
foreach ($Name in $Names) {
    if (Test-GmmpEntry $UserRoot $Name) {
        $Parents[$Name] = Get-GmmpPhysicalDirectory (Join-Path $UserRoot $Name)
    }
}
$VerifierName = "extract-gmmp$Suffix.cjs"
$PackName = "gmmp-v3-3.8.1$Suffix"
if (($Parents['GMMP-Check'] -and (Test-GmmpEntry $Parents['GMMP-Check'] $VerifierName)) -or
    ($Parents['GMMP-Packs'] -and ((Test-GmmpEntry $Parents['GMMP-Packs'] $PackName) -or
    (Test-GmmpEntry $Parents['GMMP-Packs'] "$PackName-LICENSE")))) { throw 'Existing output' }
foreach ($Name in $Names) {
    $Dir = Join-Path (Get-GmmpPhysicalDirectory $UserRoot) $Name
    if (!$Parents[$Name]) {
        & "$Node" -e "require('node:fs').mkdirSync(process.argv[1])" "$Dir"
        if ($LASTEXITCODE -ne 0) { throw 'Directory creation failed' }
    }
    $Parents[$Name] = Get-GmmpPhysicalDirectory $Dir
}
$K = Join-Path $Parents['GMMP-Packs'] $PackName
$ScriptPath = Join-Path $Parents['GMMP-Check'] $VerifierName
Write-Host "R = $R"
Write-Host "K = $K"
$ReadmePath = Join-Path $R 'README.md'
if ([IO.File]::GetAttributes($ReadmePath) -band [IO.FileAttributes]::ReparsePoint) { throw 'redirect' }
$Expected = '4f5b5de55dfe207db0129518699978455ff9981e6d032401e8d09d8b1c9b796e'
$Utf = [Text.UTF8Encoding]::new($false,$true)
$Doc = [IO.File]::ReadAllText((Join-Path $R 'README.md'),$Utf).Replace("`r`n","`n")
$Blocks = [regex]::Matches($Doc,'(?ms)^```js\n(.*?\n)^```$')
if ($Blocks.Count -ne 1) { throw 'Verifier block' }
$Bytes = $Utf.GetBytes($Blocks[0].Groups[1].Value)
$File = [IO.File]::Open($ScriptPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try { $File.Write($Bytes,0,$Bytes.Length) } finally { $File.Dispose() }
if ((Get-FileHash -LiteralPath $ScriptPath -Algorithm SHA256).Hash -ne $Expected) { throw 'Verifier hash' }
$GmmpPrepared = $true
}
```

정식 릴리스 본문과 위 두 값이 일치할 때만 실행하세요. 중단되면 일부만 생성된 폴더를 사용하지 마세요. 승인 전에 K가 확인되어야 합니다.

Run only after matching both values against the published release body. Never use a partial destination after interruption. Verify K before proceeding.

```powershell
. {
if (!$GmmpPrepared) { throw 'Complete the first block' }
$GmmpPrepared = $false
foreach ($Dir in @($R,$UserRoot) + @($Parents.Values)) {
    if ((Get-GmmpPhysicalDirectory $Dir) -cne $Dir) { throw 'redirect' }
}
if ([IO.File]::GetAttributes($ScriptPath) -band [IO.FileAttributes]::ReparsePoint) { throw 'redirect' }
$Manifest = 'd86ac31d4f8dda8a2ee755ac1a28f156055b0e01bb5501cf133ef2c63fc1d350'
$Tree = '731f1003aba970f5ef3f07862d4b6dada5fba518770a84f17635e48ed283e0c6'
if ((Get-FileHash -LiteralPath $ScriptPath -Algorithm SHA256).Hash -ne $Expected) { throw 'Verifier hash' }
$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$Receipt = & "$Node" "$ScriptPath" "$R" "$K" "$Manifest" "$Tree"
if ($LASTEXITCODE -ne 0 -or @($Receipt).Count -ne 1) { throw 'Extraction failed' }
$Proof = $Receipt | ConvertFrom-Json
if ($Proof.root -cne $K -or $Proof.manifest -cne $Manifest -or $Proof.tree -cne $Tree) { throw 'Wrong pack' }
Set-Location -LiteralPath $K
& "$Node" --input-type=module -e "import {verifyPack} from './build-pack.mjs'; import {planPin} from './tools/lib/gm3-pin.mjs'; import fs from 'node:fs'; if(verifyPack('.').length || planPin('.',fs.readFileSync('payload/PLAYBOOK.md','utf8')).split(' ')[1]!==process.argv[1]) process.exit(2)" "$Tree"
if ($LASTEXITCODE -ne 0) { throw 'Pack verification failed' }
}
```

### 설정 · Setup

처음 설치한다면 아래 순서를 따르세요. 이미 GMMP를 쓰고 있다면 위의 갱신 안내를 따르세요.

1. Node.js 20 이상과 Orca를 설치하고 사용할 AI 도구에 로그인합니다. 시험한 Node.js 버전은 22.18.0과 24.21.0입니다.
2. 외부 게임개발 스킬 팩을 준비합니다. 최소한 router 스킬이 필요하며, 없으면 4번에서 여는 마법사의 1단계에서 설치할 수 있습니다.
3. 아래 첫 번째 명령으로 이 PC에서 쓸 수 있는 도구와 모델을 확인합니다.
4. 아래 두 번째 명령으로 마법사를 엽니다. 1단계의 준비 확인에 문제가 표시되면 안내대로 해결한 뒤 진행하세요.

For a first setup follow these steps. If you already use GMMP, follow the update guide above instead.

1. Install Node.js 20 or later and Orca, and sign in to the AI tools you want to use. Tested Node.js versions are 22.18.0 and 24.21.0.
2. Prepare the external gamedev skill pack. At least its router skill is needed. If it is missing, step 1 of the wizard opened in item 4 can install it.
3. Run the first command below to see which tools and models this PC can use.
4. Run the second command below to open the wizard. If the checks in step 1 show a problem, follow the fix before you go on.

Orca와 사용할 AI 명령줄 도구가 필요합니다. 아래 두 명령은 K에서 실행합니다. 관측 파일은 매번 새 이름을 두 곳에 동일하게 쓰세요. Codex 또는 Antigravity 계정을 고정했다면 첫 명령에만 `--config "$env:USERPROFILE\.orca\gm3\config.json"`을 추가하세요. 관측 결과가 예상과 다르면 설치하지 마세요.

Use Orca and your chosen provider CLIs. Run both commands in K with the same fresh output filename. For pinned Codex or Antigravity add `--config "$env:USERPROFILE\.orca\gm3\config.json"` to the first command only. Inspect the results before launching the wizard.

```powershell
if (Test-Path -LiteralPath "$env:USERPROFILE\GMMP-Inputs\obs-381.json") { throw 'Choose a fresh name' }
node tools/cli.mjs probe --orca-home "$env:USERPROFILE\.orca" --out "$env:USERPROFILE\GMMP-Inputs\obs-381.json"
if ($LASTEXITCODE -ne 0) { throw 'Probe failed' }
```

```powershell
node tools/cli.mjs wizard --orca-home "$env:USERPROFILE\.orca" --observations "$env:USERPROFILE\GMMP-Inputs\obs-381.json" --mode-id gm3
```

브라우저에서 세부 설정과 경고를 검토하세요. 주소에 세션 토큰이 있으므로 채팅에 붙여 넣지 마세요. K의 짧은 README에 적힌 예전 1쪽 요약, 시험 묶음 수와 후보 경로 예시보다 이 버전의 절차를 따르세요.

Review detailed settings and warnings in the browser. Keep its token URL private. This guide supersedes the compact README’s historical one-page, suite-count and candidate-path examples.

## 업데이트와 복구 · Updates and recovery

- Git 사용자는 업데이트 전에 변경 사항을 보존하고 UPDATE.md를 읽으세요. v3.6.3 이하의 깨끗한 공식 git clone에서만 처음 한 번 `git pull`을 사용합니다. 이후 R의 마법사는 `.git` 폴더를 확인하고 에이전트는 원격 주소를 따로 확인합니다. 직접 열었다면 닫힌 화면에 표시된 요청 문장을 복사해 에이전트 세션에 전달하세요. 새 주 버전은 설정과 동작이 바뀔 수 있습니다. 릴리스 노트를 읽고 별도로 동의하세요. 이미 설치된 v3.7.0은 새 주 버전에 링크만 표시합니다.
- v3.7.5 이상의 K에서는 업데이트 버튼을 누르고 닫힌 화면의 요청 문장을 에이전트에게 전달하면 UPDATE.md의 Pack 절차로 새 K를 만듭니다. 이미 설치된 v3.7.4 이하는 버튼 대신 릴리스 주소를 보여 줍니다. 이때는 새 릴리스를 새 폴더에 풀고 새 K를 만드세요. Git 전환이 거부되면 사용자가 만든 파일을 보존하고 중단하세요. 버전에서 빠진 추적 파일은 git이 지울 수 있습니다. 전환 검증 실패 시 UPDATE.md 6단계에서 원래 브랜치가 있었다면 `git checkout --no-overwrite-ignore "<기록된 브랜치>"`로, 없었다면 `git checkout --no-overwrite-ignore --detach "<OLD>"`로 복원하고 커밋을 확인하세요.
- Save edits and read UPDATE.md before updating. For v3.6.3 or earlier use `git pull` once only in a clean official git clone. The R wizard checks for a .git folder and your agent verifies the origin separately. Paste the closed page’s request into your agent session. Review the release notes and explicitly approve new major versions too, as settings and behavior can change. An installed v3.7.0 shows only a link for major upgrades. In a K of v3.7.5 or later the update button leads to the Pack steps of UPDATE.md, which make a new K. In v3.7.4 or earlier, ZIP installs get the release link and unpack steps. Unpack into a new folder and extract a new K.
- Follow UPDATE.md for folder and version consent, clean status, recorded branch and OLD commit, exact tag and protected switch. Stop on refusal and preserve user files. Obsolete tracked files may disappear. If validation fails, restore the recorded branch or detached OLD in step 6 and confirm HEAD. A launcher waits for exit 0 and the exact last stderr line `wizard closed (update-requested X.Y.Z)` before asking for consent.

[릴리스 노트 / Release notes](https://github.com/manjisj/orca-game-maker-mod-pack/releases)

3.7.2부터 3.8.0까지의 설정은 불러올 수 있지만 이전 계획은 B5.plan-version으로 거부됩니다. 재점검하거나 경로가 달라지면 새 계획을 만들고 다시 승인하세요. 기존 설정과 백업을 따로 보관하고 설치 후 적용 결과와 백업을 대조하세요. 설치를 되돌릴 때 K에서 아래 명령의 거래 번호를 실제 값으로 바꾸세요. 최근 거래부터 미리보기 결과를 확인한 뒤 안전할 때만 --dry-run을 빼세요. 충돌 시 보존하고 멈추세요. E22.journal-unreadable이면 해당 파일을 제자리에 둔 채 원래 내용으로 되돌리거나 읽을 수 있게 고친 뒤 다시 실행하세요. 이전 버전을 덮어 설치하지 마세요.

Import settings of 3.7.2 through 3.8.0 but recreate old plans rejected with B5.plan-version. Replan and approve again after a refresh or path change. Preserve settings and backups, then compare installed files and backups. In K substitute the actual transaction ID, newest first. Review the preview and omit --dry-run only for safe recovery. Preserve conflicts and stop. For E22.journal-unreadable restore the verified original or make the journal readable, keeping the file in place, then run the command again. Avoid direct downgrades.

```powershell
node tools/cli.mjs rollback --orca-home "$env:USERPROFILE\.orca" --mode-id gm3 --tx "<txId>" --dry-run
```

## 변경점과 한계 · Changes and limitations

### 3.8.1 변경 · New in 3.8.1

- 동시에 진행할 카드 수: 병렬 단계마다 한 번에 진행할 카드 수의 상한이 생겼습니다. 기본값은 1단계 2개, 2단계 3개, 3단계 제한 없음이고, 단계마다 1-20개나 제한 없음으로 바꿀 수 있습니다. gm3는 상한에 닿으면 새 카드를 시작하지 않고 진행 중인 카드는 멈추지 않습니다. 이름이 gm3가 아닌 모드에서는 안내 문구로만 적용됩니다. 직접 정한 상한은 3.8.0이 읽지 못해 새 배정이 멈추므로, 3.8.0으로 되돌린다면 먼저 상한을 기본값으로 바꾸세요.
- 새 플러그인 화면: GMMP 패널을 세션, 모드, 설정의 세 탭으로 다시 만들었습니다. 밝은 테마와 어두운 테마, 좁은 폭(280픽셀)에 맞춥니다. 세션에 메시지를 보내지 않고 켜짐 기록만 바꿀 수 있고, 병렬 단계와 카드 수를 정하고, 설치 마법사를 열 세션이나 작업 폴더를 고를 수 있습니다. 모드마다 아이콘을 고르는 기능은 없어졌습니다.
- 패널에서 바로 업데이트: 처음 누르면 계획 전체를 보여 주고, 승인하면 보여 준 그대로 설치합니다. 설정한 선택은 유지되고 백업 위치와 되돌리는 명령을 알려 줍니다. 진행 중인 gm3 카드가 있거나, 릴리스와 맞는지 증명하지 못한 폴더이거나, 그사이 무엇이든 바뀌었으면 멈춥니다. 3.8.0의 플러그인에는 이 버튼이 없으니 이번에는 업데이트 준비 버튼이나 위의 갱신 안내를 따르세요.
- 마법사 없이 새 버전으로: 새 K에서 `plan --upgrade`를 쓰면 저장된 선택은 그대로 두고 버전과 스킬 팩 기준만 바꾼 계획을 만듭니다. 승인, 백업, 설치와 되돌리기는 같습니다.
- 설치 마법사: 모델이 실제로 지원하는 추론 강도만 고를 수 있습니다. 예전에 켜 둔 미지원 강도는 표시만 하고, 정리 버튼을 누를 때만 바꿉니다. 프로젝트 스킬의 설명을 한글로 보여 주고, 설치 뒤에는 열린 세션 목록에서 모드를 등록하고 알릴 세션을 직접 고릅니다.
- 진행 중인 카드 보호: 다른 모드로 연 마법사에서 gm3로 바꿔도, 진행 중인 gm3 카드가 있으면 계획과 설치를 멈춥니다. Orca가 실행 중이 아니면 이 확인을 할 수 없어 그대로 진행합니다.
- 꺼 둔 스킬의 바로가기 정리: 이 모드에서 꺼 둔 외부 스킬 팩 스킬의 바로가기가 AI 스킬 폴더에 남아 있으면 설치할 때 지웁니다. 지울 바로가기는 승인 화면에 모두 나옵니다. 스킬 원본은 그대로 두며 되돌리면 바로가기도 다시 생깁니다. 다른 모드가 쓰거나 안전하게 되돌릴 수 있는지 확인하지 못한 것은 남겨 둡니다. 계속 쓰려는 스킬이 있으면 계획을 만들기 전에 켜 두세요.
- 플러그인을 새 버전으로 바꾸기: 새 K에서 `orca plugin install "<K>/orca-plugin"`을 다시 실행하고 승인하세요. 폴더로 설치한 플러그인에 `orca plugin update`를 쓰면 예전 폴더를 다시 복사할 뿐이므로 새 버전이 되지 않습니다. 먼저 제거하지 마세요. 저장값이 지워집니다.
- 확인한 범위: 플러그인은 Orca 1.4.327의 플러그인 검사 명령과 시험용 세션, Microsoft Edge로 그린 화면으로 확인했습니다. 실제 Orca 창에서는 밝은 테마와 어두운 테마를 각각 두 가지 폭으로 확인했습니다.
- 3.8.0에서 올리면 저장된 선택은 유지됩니다. 설치 계획에는 설정 파일, 도구 확인 기록, PLAYBOOK, 안내 스킬 두 개와 시작 스킬의 백업과 교체, 그리고 지울 바로가기가 나옵니다.
- Cards at the same time: each parallel level now has a cap on the cards that run at once. The defaults are 2 cards on level 1, 3 on level 2 and no cap on level 3. Each level takes 1 to 20 or no cap. At the cap gm3 starts no new card and never stops a running one. In modes with another name the cap is guidance only. 3.8.0 cannot read caps of your own and then holds new assignments, so set them back to the defaults before you return to 3.8.0.
- New plugin panel: the GMMP panel is rebuilt with three tabs for sessions, modes and settings. It follows light and dark themes and fits a width of 280 pixels. You can change only the record of a session without sending it a message, set the parallel level and the caps, and choose the session or workspace in which the setup wizard opens. The choice of an icon for each mode is gone.
- Update from the panel: the first press shows the whole plan and your approval installs exactly what was shown. Your choices stay, and the panel names the backup and the command that takes the update back. It stops while a gm3 card is active, for a folder that cannot be proven to be the release, and when anything changed in between. The plugin of 3.8.0 does not have this button, so this time use its Prepare update button or the update guide above.
- A new version without the wizard: `plan --upgrade` in the new K makes a plan that keeps every stored choice and changes only the version and the reference of the skill pack. Approval, backup, install and rollback are the same.
- Setup wizard: only the reasoning efforts that a model really supports can be picked. An unsupported effort from before is shown and changes only when you press the cleanup button. Project skills are described in Korean on the Korean page. After an install you pick the open sessions to register and notify.
- Active cards are protected: a wizard that was opened for another mode and switched to gm3 stops the plan and the install while a gm3 card is active. Without a running Orca this cannot be checked and the wizard goes on.
- Links to switched-off skills: when a link to a skill of the external pack that this mode does not use is left in an AI skills folder, the install removes it. The approval page lists every link. The skill itself stays, and a rollback makes the link again. A link that another mode uses, or that cannot be proven safe to restore, is kept. Switch a skill on before planning when you want to keep it.
- Moving the plugin to a new version: run `orca plugin install "<K>/orca-plugin"` again from the new K and approve it. For a plugin that was installed from a folder `orca plugin update` only copies the old folder again. Do not uninstall it first, because that deletes its saved values.
- What was checked: the plugin passed the plugin checks of Orca 1.4.327, ran with made-up sessions and was drawn in Microsoft Edge. In a live Orca window it was looked at in the light and the dark theme, each in two widths.
- Updating from 3.8.0 keeps your stored choices. The install plan lists backups and replacements of the settings file, the record of the tools on this computer, the PLAYBOOK, two guide skills and the start skill, and the links it removes.

### 3.8.0 변경 · New in 3.8.0

- 다시 설치하지 않고 바꾸는 설정: 병렬 기준, 카드를 나누는 스킬 수, 수정 횟수, 담당자를 바꾸기 전 확인 간격을 정해진 범위 안에서 바꿀 수 있습니다. 값은 사용자 폴더의 .orca/.gmmp-runtime에 따로 저장되므로 설치된 파일과 배포팩은 바뀌지 않습니다. 저장한 값이 없으면 3.7.8과 같은 기본값을 씁니다. 파일이 손상되면 새 배정만 멈추고 하던 작업의 확인은 계속합니다.
- 제공자 잠시 끄기: Claude, Codex, Antigravity를 끄면 새 배정에만 적용됩니다. 아직 시작하지 않은 역할은 미리 정한 1:1 백업으로 가고, 백업이 없으면 기다립니다. 이미 시작한 역할은 같은 대화로 이어 갑니다. gm3는 보내기 직전에 설정을 한 번 더 확인합니다. 이름이 gm3가 아닌 모드에서는 안내 문구로만 적용됩니다.
- 세션 기록: 모드를 켠 대화가 자신을 기록하도록 시작 스킬이 안내합니다. 설치 마법사는 이 기록으로 제목에 모드 이름이 없는 대화에도 업데이트를 알리고, 모드를 끈 대화와 다른 AI로 바꾼 대화는 뺍니다. 기록에 실패해도 모드와 배정은 그대로 진행합니다.
- Orca 플러그인(선택): Orca 1.4.323 이상에서 `orca plugin install "<K>/orca-plugin"`을 실행하면 Orca 오른쪽에 GMMP 패널이 생깁니다. 세션별 모드를 켜고 끄고, 위의 숫자와 제공자, 아이콘, 업데이트를 다룹니다. Orca는 설치할 때 이 컴퓨터에 접근하는 권한의 승인을 묻습니다. 세션 목록을 읽고 설정을 저장하는 데 필요하며, 내용을 확인한 뒤 Orca가 보여 준 명령으로 승인하세요. 플러그인이 없어도 GMMP는 그대로 동작합니다.
- 업데이트 준비 버튼: 플러그인이 새 릴리스를 받아 릴리스 페이지의 두 해시로 확인하고, 지금 팩 옆에 새 폴더를 만든 뒤 설치 마법사를 엽니다. 설치는 마법사에서 직접 승인합니다. 해시가 다르거나, 인터넷이 끊기거나, 새 폴더가 이미 있거나, 진행 중인 gm3 카드가 있으면 멈추고 지금 팩과 설치된 모드를 그대로 둡니다. 새 버전은 패널을 열 때 하루에 한 번까지 확인하며 개인 정보는 보내지 않습니다.
- 플러그인을 새 버전으로 바꾸기: 새 K에서 같은 설치 명령을 다시 실행하고 승인하세요. 폴더가 달라져 Orca가 승인을 다시 묻습니다. 설정은 남습니다. `orca plugin update`는 처음 설치한 폴더를 다시 복사하므로 새 버전이 되지 않습니다. 먼저 제거하면 아이콘 선택 같은 플러그인의 저장값이 지워집니다.
- 확인한 범위: 플러그인은 Orca 1.4.324의 플러그인 검사 명령과 시험용 세션으로 확인했습니다. 실제 Orca 화면에 올려 쓰는 시험은 아직 하지 않았습니다.
- 3.7.8에서 올리면 저장된 선택은 유지됩니다. 설치 계획에는 PLAYBOOK, 안내 스킬 세 개와 시작 스킬의 백업과 교체가 나옵니다.
- Settings without a reinstall: change the parallel thresholds, the number of skills that splits a card, the number of core fixes and the pause before a card changes hands, each within fixed limits. The values are kept apart in .orca/.gmmp-runtime of your profile, so installed files and the pack stay as they are. Without saved values the same defaults as 3.7.8 apply. A damaged file only holds new assignments; work that is already out is still confirmed.
- Pausing a provider: switching Claude, Codex or Antigravity off affects new assignments only. A role that has not started goes to its fixed 1:1 backup, or waits when there is none. A role that has started goes on in the same conversation. gm3 looks at the settings once more right before it sends. In modes with another name the switches are guidance only.
- Session records: the start skill asks a conversation that turns the mode on to record itself. The wizard uses the record to tell such conversations about an update even when their title does not name the mode, and leaves out those that turned the mode off or changed to another AI. A failed record never stops the mode or an assignment.
- Orca plugin (optional): with Orca 1.4.323 or later, `orca plugin install "<K>/orca-plugin"` adds a GMMP panel on the right side of Orca. It turns the mode of each session on and off and holds the numbers and providers above, icons and updates. During the install Orca asks you to approve access to this computer. The plugin needs it to read the list of sessions and to save settings. Read what Orca shows, then approve with the command it prints. GMMP works the same without the plugin.
- Prepare update button: the plugin downloads the new release, checks it against the two hashes of the release page, makes a new folder beside the current pack and opens the setup wizard. You approve the install in the wizard. With a different hash, no internet, a folder that is already there or an active gm3 card it stops and leaves the current pack and the installed mode as they are. Opening the panel looks for a new version at most once a day and sends no personal data.
- Moving the plugin to a new version: run the same install command from the new K and approve it. Orca asks again because the folder is another one. Settings stay. `orca plugin update` copies the folder of the first install again and does not bring a new version. Removing the plugin first deletes its saved values, such as the chosen icons.
- What was checked: the plugin passed the plugin checks of Orca 1.4.324 and ran with made-up sessions. It has not been used in a live Orca window yet.
- Updating from 3.7.8 keeps your stored choices. The install plan lists backups and replacements of the PLAYBOOK, three guide skills and the start skill.

### 3.7.8 변경 · New in 3.7.8

- 프로젝트의 스킬 폴더: 마법사 5단계가 Orca에 등록된 프로젝트에서 .agents/skills와 .claude/skills 폴더를 찾아 보여 줍니다. 목록에 없는 폴더는 전체 경로를 직접 적습니다. 폴더는 꺼진 상태로 나오며, 켜기 전에는 스킬 내용을 열지 않습니다. 켠 폴더의 스킬은 하나씩 고르거나 '전체 켜기'로 한 번에 켭니다. Orca가 답하지 않아도 마법사는 열립니다.
- 적용 범위: 폴더마다 모든 프로젝트에서 쓰는 '공용'과 고른 프로젝트에서만 쓰는 '프로젝트 전용' 중 하나를 고릅니다. 전용 폴더는 AI 도구의 공용 스킬 폴더에 바로가기를 만들지 않습니다. 바꿀 수 없으면 이유를 알려 주고 설정을 그대로 둡니다. 전용 폴더는 설치를 승인할 때 모드 폴더의 project-skills.json에 저장됩니다. 계획을 만든 뒤 폴더 설정을 바꾸면 새 계획을 만들어 다시 승인해야 하며, 설치를 되돌리면 이 파일도 함께 돌아갑니다.
- 작업자 안내: worker-routing 스킬이 작업자에게 `node tools/project-skills.mjs`의 list, path, check 명령을 쓰게 합니다. 이 명령은 작업 폴더와 Orca가 배정한 작업 공간이 같은 프로젝트일 때만 전용 스킬을 알려 줍니다. 작업 공간 정보를 받지 못하는 채팅형 작업자는 Orca에 한 번 물어 확인합니다. 확인할 수 없으면 전용 스킬 없이 작업을 계속합니다. 담당자가 쓴 전용 스킬을 검수자가 받지 못했으면 검수를 멈추고 기록합니다. 실제 AI 작업자가 이 안내를 그대로 따르는지는 아직 확인하지 않았습니다.
- 빨라진 복구와 계획: 중단된 첫 설치를 되돌리는 시간이 스킬 39개에서 38.5%와 39.9%, 120개에서 56.0%와 57.1% 줄었습니다. 앞은 Node.js 24, 뒤는 22의 값입니다. 업데이트 계획을 만드는 시간은 39.0%에서 57.3%까지 줄었습니다. 스킬 120개를 되돌릴 때 쓰는 최대 메모리는 Node.js 24에서 300 MB에서 87 MB로 줄었지만, 120개를 처음 설치할 때는 79 MB에서 171 MB로 늘었습니다. Windows PC 한 대에서 같은 기능의 개선 전 코드와 5번씩 번갈아 쟀습니다. 시간은 중앙값, 메모리는 가장 큰 값이며 PC마다 다릅니다. 바뀐 파일이 적은 업데이트를 되돌리는 시간은 거의 같습니다.
- 유지한 안전장치: 디스크에 기록을 확정하는 횟수는 그대로입니다. 확인을 마친 설치 기록과 경로만 다시 계산하지 않습니다. 되돌리는 동안에는 단계마다 설치 기록이 바뀌지 않았는지 디스크에서 다시 읽고, 계획이 끝나면 경로를 다시 확인합니다. 달라졌으면 멈춥니다. 속도 개선은 별도 프로그램 없이 Node.js 코드로만 했고, 이 때문에 배포팩이 8,521바이트 커졌습니다.
- 시험 안정화: 화면이 멈추기 전에 배치를 재거나, 끝난 프로그램의 번호를 Windows가 다시 써서 가끔 실패하던 시험을 고쳤습니다. 설치되는 기능과는 관계없습니다.
- 3.7.7에서 올리면 저장된 선택은 유지되고 이미 추가한 스킬 폴더는 공용으로 남습니다. 설치 계획에는 빈 project-skills.json 추가와 worker-routing 안내의 백업과 교체가 나옵니다.
- Skill folders of your projects: step 5 of the wizard finds the .agents/skills and .claude/skills folders of the projects registered in Orca. For any other folder, enter its full path. Folders are listed as off, and no skill is opened before you turn its folder on. Turn on the skills of a folder one by one or all at once. The wizard also opens when Orca does not answer.
- Where a folder applies: each folder is either shared with every project or used in one chosen project only. A project-only folder gets no shortcut in the shared skill folders of the AI tools. If a change is not possible, the page gives the reason and keeps your settings. Project-only folders are saved in project-skills.json of the mode folder when you approve the install. A folder change after the plan was made needs a new plan and a new approval. Rollback restores this file too.
- Worker guidance: the worker-routing skill tells workers to use the list, path and check commands of `node tools/project-skills.mjs`. They hand out a project skill only when the working folder and the workspace assigned by Orca belong to the same project. A chat worker that gets no workspace information asks Orca once. When this cannot be confirmed, the work goes on without project skills. A review stops with a record when the reviewer was not given a project skill that the author used. Whether live AI workers follow this guidance has not been verified yet.
- Faster recovery and planning: undoing an interrupted first install takes 38.5% and 39.9% less time with 39 skills and 56.0% and 57.1% less with 120 skills. The first value is for Node.js 24, the second for 22. Making an update plan takes 39.0% to 57.3% less time. On Node.js 24 with 120 skills, peak memory fell from 300 MB to 87 MB while undoing and rose from 79 MB to 171 MB during the first install. Both versions of the same features ran 5 times in turn on one Windows PC. Times are medians and memory is the highest value. Results differ between PCs. Undoing an update that changed few files takes about the same time as before.
- Unchanged safety: writes are confirmed on disk as many times as before. Only install records and paths that were already checked are not calculated again. During a rollback the install record is read from disk again before every step, and paths are checked again at the end of a plan. Any difference stops the work. The speedup is plain Node.js code without a separate program and adds 8,521 bytes to the pack.
- More stable tests: two causes of rare test failures are fixed, measuring a page before it came to rest and a reused Windows process number. Installed features are not affected.
- Updating from 3.7.7 keeps your stored choices, and skill folders you already added stay shared. The install plan lists an empty project-skills.json and a backup and replacement of the worker-routing guide.

### 3.7.7 변경 · New in 3.7.7

- 함께 진행할 작업: 이미 카드를 진행 중인 회사에 카드를 더 맡길지를 남은 사용량으로 정합니다. 1단계는 75%, 2단계(기본값)는 50%, 3단계는 25% 이상 남았을 때만 새 카드를 더합니다. 5시간과 주간 사용량 중 더 많이 쓴 쪽을 기준으로 하며, 두 값이 모두 없으면 한도 오류가 날 때까지 허용합니다. 카드 개수 제한은 없고 진행 중인 작업은 멈추지 않습니다. 원하는 단계를 조율 세션에 말하면 재설치 없이 바뀝니다. 단계는 세션 기록 폴더마다 따로 저장되고 새 폴더는 2단계로 시작합니다.
- 진행 지침: 이용자가 승인한 필수 한도만 작업을 막습니다. 에이전트가 한도를 더하거나 조이려면 먼저 물어야 합니다. 같은 갈래의 카드가 두 번째로 중단되면 다시 설계하기 전에 범위를 줄일지 묻습니다. 작업 지시서는 이용자 결정, 더한 제한, 푼 제한을 적은 세 줄로 시작합니다. 답변 언어는 이용자의 지침을 따르고 지침이 없으면 대화 언어를 씁니다.
- gm3 배정: Orca 응답에서 알려진 항목의 이름 표기나 위치가 바뀌어도 읽습니다. 두 값이 서로 다르면 지금처럼 멈춥니다. 응답을 쓸 수 없으면 어느 명령의 어느 항목이 문제인지 알려 주며 값, 번호, 사용자 경로는 표시하지 않습니다.
- gm3 배정: 멈추면 실행 문제인지 검수 판정인지, 작업자가 시작됐는지, 다음에 할 안전한 일과 재개할 기록 위치를 함께 알려 줍니다. GM3.runtime과 GM3.live-disabled는 이전의 짧은 문구를 그대로 씁니다.
- 마법사 3단계와 4단계: 칸에서 모델을 바꾸면 바로 저장합니다. 새 모델이 지금 강도를 지원하지 않으면 아직 저장되지 않았다고 알리고 강도를 고르게 합니다. 회사를 바꿀 때 자동으로 넣는 모델은 작은 작업에 가벼운 모델, 큰 작업에 강한 모델입니다. 자동 백업과 같은 값을 다시 골라도 자동 상태를 유지합니다. 2D 보정 담당과 백업의 회사가 겹치면 이유와 고를 수 있는 회사를 보여 줍니다.
- 마법사 5단계: 공식 스킬 83개와 시스템 스킬 5개에 언제 쓰는지 한글과 영어 한 문장으로 설명합니다. 같은 이름을 두 번 적지 않고, 항목을 바꾸거나 검색할 때 키보드 위치가 유지됩니다. 개인 스킬 우선 설정은 목록 위의 별도 체크박스입니다. 개인 스킬의 설명은 번역하지 않고 원문을 보여 줍니다.
- 표시 수정: 추가 트랙이 안내서에 두 번 나오던 문제, 스킬 설명에 따옴표와 주석이 함께 나오던 문제, 빠진 스킬이 없는데도 목록이 잘렸다고 경고하던 문제, 이름이 다른 폴더로 연결된 시스템 스킬이 개인 스킬로 나오던 문제를 고쳤습니다. 홈 기호로 시작하는 추가 스킬 폴더 경로에 ..가 있으면 거부합니다.
- 3.7.6에서 올리면 시작 스킬의 설명 문장도 바뀌므로 설치 계획에 그 파일의 백업과 교체가 나옵니다. 저장된 선택은 그대로 유지됩니다.
- Parallel cards: when a provider already runs a card, its remaining usage decides whether it takes another. Level 1 needs at least 75% left, level 2 (default) 50% and level 3 25%. The higher of the 5-hour and weekly usage counts. When neither is reported, cards are allowed until a quota error. There is no cap on the number of cards, and running work is never stopped. Tell the coordinator session which level you want. No reinstall is needed. Each session record folder keeps its own level, and a new one starts at level 2.
- Coordination rules: only hard limits that you approved can block work. An agent that wants to add or tighten a limit must ask first. When cards of the same line stop for the second time, you are asked whether to cut the scope before a redesign. Each task spec opens with three lines for your decision, added limits and lifted limits. Replies follow your language instructions, or the language of the conversation when there are none.
- gm3 dispatch: Orca answers are still read when a known field changes its spelling or moves to another known place. Two values that disagree still stop it. When an answer cannot be used, the command and the field are named without showing values, ids or user paths.
- gm3 dispatch: a stop now tells you whether it is a runtime problem or a review decision, whether a worker started, the next safe step and the record to resume from. GM3.runtime and GM3.live-disabled keep their earlier short message.
- Wizard steps 3 and 4: changing the model of a cell saves it at once. If the new model does not support the current effort, the wizard says that nothing is saved yet and asks for an effort. After a provider change, automatic picks give lighter models to small tasks and stronger ones to large tasks. Picking the value a backup already gets automatically keeps it automatic. If the 2D correction and its backup name the same provider, the page explains why and lists the providers you can pick.
- Wizard step 5: 83 official and 5 system skills have one sentence in Korean and English on when to use them. Names are no longer repeated, and the keyboard position is kept while you switch items or search. The priority of personal skills is a separate checkbox above the list. Descriptions of personal skills are shown in their original language.
- Display fixes: extra tracks no longer appear twice in the guide, skill descriptions no longer show quotes and comments, the list is reported as cut only when a skill is really left out, and a system skill linked to a folder with another name is no longer listed as personal. An extra skill folder path that starts with the home sign and contains .. is refused.
- Updating from 3.7.6 also changes the description line of the entry skill, so the install plan lists a backup and a replacement of that file. Your stored choices are kept.

### 3.7.6 변경 · New in 3.7.6

- 마법사 1단계가 설치 전 준비 상태를 먼저 보여 줍니다. Node.js, 배포팩, 도구 확인 기록, 외부 스킬 팩과 router 스킬, AI 도구별 로그인과 모델, Orca 실행 파일을 읽기만 하며 검사하고 문제마다 해결 방법을 알려 줍니다. 해결한 뒤 같은 화면의 버튼으로 다시 검사할 수 있습니다.
- 처음 설치 순서를 네 단계로 정리했습니다. 외부 게임개발 스킬 팩의 router 스킬이 먼저 있어야 하며, 읽을 수 없으면 B3.router로 설치가 막힙니다. 마법사 1단계에서 설치할 수 있습니다.
- 프리셋이나 저장된 설정에 필요한 모델이 이 PC에 없으면 회사와 모델 이름을 알려 주고 멈춥니다. 다른 모델로 자동으로 바꾸지 않으므로 목록에서 직접 고르거나 그 회사를 제외하세요. 예를 들어 Antigravity에 gemini-4-neon이 없으면 균형형과 최대 성능형은 직접 고르기 전까지 진행되지 않습니다.
- 모델은 있지만 프리셋이 쓰는 강도가 확인되지 않은 경우를 모델이 없는 경우와 구분해 안내합니다.
- 저장된 설정을 고칠 때는 이 PC에 없는 모델을 쓰던 칸만 고른 모델로 바뀝니다. 허용한 모델 8개가 모두 이 PC에 있으면 B2.pool-full로 멈추니 2단계에서 하나를 끄거나 그중에서 고르세요.
- 절약형 프리셋은 Claude의 가벼운 모델로 다시 Haiku 5.5를 먼저 고릅니다. 쓸 수 없으면 Sonnet 5.5, 그다음 Sonnet 5.6을 고릅니다. 큰 작업과 최종 시험을 포함한 Claude 역할 전체가 Haiku가 될 수 있으니 품질이 더 중요하면 다른 프리셋을 고르세요. 저장된 설정은 자동으로 바뀌지 않습니다.
- 영어 화면에서 절약형과 최대 성능형의 이름이 한글로 나오던 문제를 고쳤습니다.
- Step 1 of the wizard first shows whether this PC is ready. It checks Node.js, the pack, the tool check record, the external skill pack with its router skill, sign-in and models of each AI tool, and the Orca program. It only reads, and it names a fix for every problem. A button on the same page runs the checks once more.
- The first setup is now four numbered steps. The router skill of the external gamedev skill pack must come first, and B3.router blocks the install until it can be read. Step 1 of the wizard can install it.
- When a model that a preset or a stored config needs is not on this PC, the wizard names the provider and the model and stops. It never swaps in another model. Pick one from the list or exclude the provider. Without gemini-4-neon in Antigravity, for example, Balanced and Max Performance wait for your choice.
- The wizard tells a missing model apart from a model that is on this PC but was not confirmed at the efforts the preset uses.
- Repairing a stored config changes only the entries whose model is not on this PC. If all eight allowed models are on this PC, the repair stops with B2.pool-full. Turn one off in step 2 or pick one of them.
- The economy preset picks Haiku 5.5 first again as the lighter Claude model, then Sonnet 5.5, then Sonnet 5.6. All Claude roles, including large tasks and final QA, can then run on Haiku. Choose another preset when quality matters more. Stored configs are not changed.
- The English page no longer shows the Korean names of the Economy and Max Performance presets.

### 3.7.5 변경 · New in 3.7.5

- .git이 없는 K에서도 업데이트 버튼을 쓸 수 있습니다. 에이전트가 새 릴리스 본문에 적힌 두 해시와 대조한 뒤 K 옆에 새 K를 만들고, 이전 K는 그대로 둡니다. 이 버튼은 3.7.5부터 있으므로 3.7.4 이하에서는 이번 한 번만 직접 새 K를 만들어야 합니다.
- 마법사의 차단·검사 메시지가 한글로 나오고 코드도 함께 표시됩니다. 2단계 모델은 최신·상위 모델부터 보여 주며 자동 선택 결과는 바뀌지 않습니다. 6단계의 설치 상세 내역은 처음에 접혀 있습니다. 승인 전에 펼쳐 확인하세요.
- 설치 뒤 알림은 마법사를 연 Orca 세션의 이름으로만 보냅니다. 보낼 세션이 없거나 Orca가 거부하면 복사해 쓸 문구를 보여 줍니다. 필요하면 wizard에 --from으로 본인 세션의 핸들을 지정하세요.
- Orca가 관리하는 Claude 계정으로만 로그인한 PC가 B1.login으로 막히던 문제를 고쳤습니다. Orca의 계정 기록과 최근 30분 안의 사용량 확인이 모두 맞을 때만 로그인으로 봅니다.
- 외부 스킬 팩의 새 목록 형식(gamedev 묶음 이름)을 읽고 스킬을 실제 분류로 묶습니다. GitHub 요청 한도에 걸리면 이유와 기다릴 시간을 표시합니다.
- gm3 배정: Orca 1.4.317 이후 Antigravity가 맞는 모델인데도 mismatch-stop으로 멈추던 문제(3.7.4의 알려진 문제)와 Orca 1.4.318을 다시 시작한 뒤 이미 끝난 작업자 때문에 이어서 배정하지 못하던 문제를 고쳤습니다.
- gm3 배정: 같은 실행에 있는 다른 카드의 작업을 그 카드의 기록으로 확인해, 끝난 작업이 새 배정을 막는 경우를 줄였습니다. 보내기 직전에 다른 카드의 기록이 바뀌면 보내지 않고 취소합니다.
- The update button now also works in a K, which has no .git folder. Your agent checks the new release against the two hashes in its release text and makes a new K beside the old one, which stays. The button exists from 3.7.5 on, so 3.7.4 and earlier need one last manual K.
- Wizard blocks and checks have Korean texts next to their codes. Step 2 lists the newest and strongest models first without changing automatic picks. The install details in step 6 start closed. Open and read them before approval.
- The notice after an install is sent only in the name of the Orca session that opened the wizard. Without one, or when Orca refuses it, you get a text to copy. Pass your own session handle with wizard --from if needed.
- A PC signed in only through a Claude account managed by Orca is no longer blocked by B1.login. It counts as signed in only when the Orca account record and a usage reading from the last 30 minutes agree.
- The new list format of the external skill pack (bundle name gamedev) is read and skills are grouped by their real category. When the GitHub limit is reached, the reason and the waiting time are shown.
- gm3 dispatch: fixes the mismatch-stop for Antigravity workers with the right model on Orca 1.4.317 and later (the known issue of 3.7.4) and the block caused by finished workers after a restart of Orca 1.4.318.
- gm3 dispatch: tasks of other cards in the same run are checked against the records of those cards, so finished work blocks new dispatches less often. If such a record changes right before sending, nothing is sent and the dispatch is cancelled.

### 3.7.4 변경 · New in 3.7.4

- Orca 1.4.315에서 바뀐 작업 목록과 배정 상세 형식을 읽습니다. 예약되지 않은 배정은 안내에 따라 확인한 뒤 다시 시도할 수 있습니다.
- Claude 기본값이 Sonnet 5.6과 Opus 5.6으로 바뀌었습니다. 저장된 5.5 설정은 자동으로 바뀌지 않으며 두 버전을 모두 쓸 수 있습니다. 5.6으로 옮기려면 새로 관측한 뒤 모델을 고르세요. 실제 시작 확인은 강도 high에서만 했고 나머지 강도는 Claude 도움말 기준입니다.
- 절약형 프리셋이 Claude의 가벼운 모델로 Haiku 5.5 대신 Sonnet 5.5를 고르도록 바뀌었습니다. 3.7.6부터는 다시 Haiku 5.5를 먼저 고릅니다.
- 저장된 5.5 기본 설정에 명령줄 preset-apply를 그대로 쓰면 B2.pool-range로 막히고 파일은 바뀌지 않습니다. --reset-manual을 지정하거나 먼저 5.6으로 옮기세요. 마법사 단추에는 해당하지 않습니다.
- Reads the task list and dispatch detail formats introduced in Orca 1.4.315. A dispatch that was never reserved can be retried after the guided check.
- Claude defaults are now Sonnet 5.6 and Opus 5.6. Stored 5.5 settings are not changed and both versions stay available. To move, take fresh observations and select the models. Live starts were confirmed at high effort only. Other efforts follow the Claude help text.
- The economy preset picked Sonnet 5.5 instead of Haiku 5.5 as the lighter Claude model. From 3.7.6 on it picks Haiku 5.5 first again.
- CLI preset-apply on a stored 5.5 default config stops with B2.pool-range and writes nothing. Use --reset-manual or move to 5.6 first. The wizard buttons are not affected.

### 승인 화면 · Approval

16,000자(JavaScript 문자열 길이 기준)를 넘으면 E12로 중단하는 대신 항목을 묶습니다. 짧은 요약에는 경로가 줄거나 중복될 수 있습니다. 승인 전 전체 상세 화면 또는 `details --plan F --page N`의 모든 쪽과 해시, 실제 대상을 확인하세요. 잠겨 있으면 기다리고 원인을 확인하세요. 설치·복구 중 폴더 교체, 충돌이나 정전까지 보호하지 못합니다.

Above 16,000 JavaScript string units the summary groups entries instead of blocking on E12. Short summaries may shorten or duplicate path labels. Before approval inspect the complete details, digest and targets. If locked, wait and diagnose. There is no guarantee against crashes, power loss or concurrent folder swaps.

### 계정과 스킬 · Accounts and skills

Claude 계정 고정을 해제하고 세션 폴더부터 확인한 뒤 기본 폴더를 봅니다. 직접 뺀 기본 연결은 다시 추가하지 않으며 이전 계정 폴더의 바로가기는 더 이상 관리하지 않습니다. 고정 계정이 남은 관측은 B1.account로 막힙니다. 새로 관측하고 Claude에는 --accounts를 쓰지 마세요. 고정하지 않은 Codex는 Orca 선택 계정을 확인하며 식별하지 못하면 이전 방식을 씁니다. 선택 계정의 캐시가 비어 있을 수 있습니다. Codex·Antigravity 고정은 probe --config로 유지하세요.

Claude pins are removed. Lookup checks the session folder then the default. Removed default rows stay removed and old account-folder shortcuts remain unmanaged. Replace observations naming a Claude pin after B1.account. Do not pass Claude via --accounts. Unpinned Codex uses the resolved Orca selection or the previous lookup if unresolved. The selected cache may be empty. Keep explicit Codex and Antigravity pins with probe --config.

공용 폴더의 시스템 스킬과 직접 고르는 개인 스킬을 구별합니다. 추가 폴더는 선택 사항이며 세션에만 있는 한정 스킬은 이름만 전달합니다. 목록에 없으면 작업자가 `.agents/skills/<name>/SKILL.md`를 사용자 홈에서 찾습니다. router 누락은 B3, 선택 항목 누락은 W4를 확인하세요. 검색·편집 이력·관측 기록에서 계정 정보를 가려도 과거 파일이나 직접 입력한 값은 남습니다. 승인 전에 민감한 이름을 빼세요.

Distinguish shared system skills from selected personal skills. Extra roots are opt-in. Limited session-only skills pass names without links. Workers try the shared home path `.agents/skills/<name>/SKILL.md` before recording a gap. Check B3 for missing router and W4 for missing selections. Discovery, edit history and probe records mask account-derived data, without retroactive cleanup or guaranteed anonymity. Remove sensitive choices before approval.

- 명령줄 probe는 모델 캐시나 Claude 설정을 읽지 못해도 형식이 유효하면 PASS(0)를 반환하고 --out 파일을 교체할 수 있습니다. 읽기 실패가 출력에 표시되지 않을 수 있습니다. 마법사의 ‘모델 다시 확인’은 이전 정보가 사라지는지 검사합니다.
- CLI probe can return PASS (0) and replace --out with schema-valid observations even when a model cache or Claude settings could not be read. Its output does not list those read failures. The wizard checks for loss of prior evidence when you use Check models again.
- 이후 세션에서 원래 계정 고정 정보가 없으면 저장한 직접 입력 항목이 작업자 지침에 다시 나타날 수 있습니다.
- In a later session without the original account pin, a retained typed choice can reappear in worker instructions.

### 모델 관측 · Model refresh

성공하면 승인이 무효화되므로 새 계획을 검토하세요. 실패로 확인되면 이전 정보와 계획을 유지합니다. 결과가 불확실하면 상태부터 확인하세요. Claude 설정이 없으면 기본 모델만 보일 수 있습니다. 새 경로에 관측하고 비교하세요. 종료가 늦거나 임시 파일이 남을 수 있습니다.

Success invalidates approval and requires a new plan. A confirmed failure retains prior evidence and plan. Verify uncertain status before retrying. Missing Claude settings can yield built-ins only. Compare fresh outputs. Shutdown may be delayed and temporary files can remain.

### 검수자와 백업 · Reviewers and backups

지원되는 역할에서 검수자와 백업의 회사·모델·강도를 직접 고르거나 자동으로 두고, 필요 없으면 백업을 끄세요. 사용 가능한 조합과 기본·백업 범위 오류를 따로 확인하세요. W2 중복은 새 세션이 필요합니다. 회사만 남은 기존 2D 보정 백업은 모델과 강도를 지정해야 켜지며 L로 자동 배정되지 않습니다. 회사 변경 후 호환되지 않는 수동값이 사라질 수 있습니다. 편집이 거부돼도 미리보기를 새로 만드세요. 영어 화면에도 일부 3D·오디오 범위와 이름, 요약은 한글로 남습니다.

Choose eligible reviewer and backup providers, models and effort manually or automatically where offered, or disable a backup. Primary and backup range errors are separate. W2 overlap needs a fresh session. Legacy provider-only 2D correction backup hints stay inactive until model and effort are explicit, with no automatic L assignment. Provider changes can drop incompatible overrides. Even rejected edits can invalidate preview. Some 3D/audio scopes, names and summaries remain Korean.

마법사의 백업 편집은 공식 설치 목록을 검증합니다. 시험에서는 기존 고정 목록 밖의 7개를 포함한 선택 43개와 기본 22칸을 유지했습니다. 누락·오래된 정보·비공식·가짜 항목은 차단됩니다. 명령줄 backup-rule, 관측만 제공한 validate 및 마법사 포함 프리셋은 고정 목록만 씁니다. 실제 목록은 validate에 --orca-home을 지정해 확인하세요.

Wizard backup edits verify the official inventory. The fixture retained 43 selections including seven beyond the pin and all 22 primary cells. Missing, stale, unofficial or invented entries remain blocked. CLI backup-rule, observations-only validate and presets including wizard presets still use the pin only. Use validate with --orca-home for live inventory.

### 외부 스킬 팩 · External skill pack

GMMP와 외부 팩을 따로 확인합니다. 설치 여부, 최신·더 새 버전, 갱신 가능, 불완전·복구 필요, 확인 불가, 요청 한도 표시는 각각 쓰기 허가와 다릅니다. 두 페이지에서 커밋 최대 200개를 보며 더 깊거나 갈라진 이력은 단정하지 않습니다. 예전 비고정 항목은 설치 잠금 기록과 흔적에 의존합니다. 편집·부분 설치 폴더는 직접 복구하고 검사해야 할 수 있습니다. 전역 npm 작업은 변하는 원본을 따라 파일을 덮어쓸 수 있어 특정 버전이나 복원을 보장하지 않습니다. 시간 초과 후 하위 프로세스를 확인하세요. GitHub 익명 한도는 공유됩니다. --no-update-check는 두 조회를 끄지만 수동 첫 설치는 가능합니다.

GMMP and external pack checks are separate. Installed, current, newer, update available, absent, incomplete, repair, unknown and rate-limited states do not by themselves authorize writes. Two pages return up to 200 commit nodes, with no guarantee for deeper or divergent histories. Older non-pin membership relies on installer lock and traces. Edited or partial folders may need manual restoration and inspection. Explicit global npm actions follow a moving source and may overwrite files, without a pinned result or rollback guarantee. Inspect surviving descendants after timeout before writing again. Anonymous GitHub quota is shared. --no-update-check disables both checks while allowing manual first installation.

### gm3 배정 · gm3 dispatch

검증한 K를 고정하고 ORCA_CLI_COMMAND에 신뢰한 orca.exe의 실제 절대 경로를 대소문자와 역슬래시까지 정확히 지정하세요. 이동했다면 새 계획을 승인해 안내서를 다시 만드세요. GM3PIN을 고치지 마세요. 담당자 한 명과 별도 검수자를 유지하고 최종 시험은 새 세션에서 합니다. 한도 초기화 뒤 기록을 대조해 같은 대화로 재연결하세요. 최초 배정 증거는 필수입니다. 같은 대화·배정 칸·모델이 확인되고 재개 강도만 빠지면 최초 강도를 ‘재확인 안 됨’으로 표시합니다. 불일치는 중단하고 근거가 부족하면 대기하세요. 결과가 불분명하면 재시도 전에 reconcile로 확인하세요. 직접 명령과 이름을 바꾼 모드는 보호되지 않습니다. 우회하지 마세요. 외부 서비스와의 동시 복구를 보장하지 않습니다.

Keep K immutable and set ORCA_CLI_COMMAND to the trusted real absolute orca.exe path with exact casing and backslashes. Regenerate the guide through a newly approved plan after moving. Never edit GM3PIN. Keep the same owner and separate reviewer, with fresh final QA. After quota reset reconnect using evidence. Initial proof is required. Only a proven same conversation, cell and model missing resumed effort may continue with original effort marked “not reconfirmed”. Stop on mismatch, pause for missing proof and reconcile uncertainty before retrying. Direct commands and renamed modes bypass the guard. Do not use them as workarounds. No distributed crash recovery guarantee.

### 검증 범위와 라이선스 · Verification and license

미등록 모델의 회사 순서를 일정하게 했습니다. 회귀 시험과 검증기 수정 대부분은 시험 자료와 기준에 해당합니다. Windows의 Node.js 22.18.0과 24.21.0에서 격리 시험했습니다. 실제 Orca 배정, 제공자 응답, 모든 Git 경로·플랫폼은 검증하지 않았습니다. 엔진별 스킬 범위는 Unity이며 새 엔진 지원은 없습니다. 비공식 무서명 도구입니다. 코드에는 MIT 라이선스가 적용됩니다. 외부 게임 개발 스킬 팩 gamedev-skills/awesome-gamedev-agent-skills(Apache-2.0)는 따로 설치하며 제삼자 스킬 본문과 미디어·에셋은 포함하지 않습니다.

Unregistered model providers have deterministic ordering. Most regression and validator corrections concern tests and fixtures. Isolated evidence covers Windows with Node.js 22.18.0 and 24.21.0. Live Orca dispatch, provider responses and all Git flows and platforms have not been verified. Engine skills cover Unity with no new engine support. Unofficial, unsigned MIT code. Install [gamedev-skills/awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0) separately. No third-party skill bodies, media or assets are bundled.

## 버전 이력 · History

- **v3.8.1 (현재)** 동시 카드 상한, 새 플러그인 화면과 바로 업데이트, 마법사 개선, 바로가기 정리 / Card caps, a new plugin panel with direct updates, wizard improvements, link clean-up
- **v3.8.0**: 다시 설치하지 않는 설정, 세션 기록, 선택형 Orca 플러그인 / Settings without a reinstall, session records, an optional Orca plugin
- **v3.7.8**: 프로젝트별 스킬 폴더, 더 빠른 설치·복구·계획 / Skill folders for each project, faster install, recovery and planning
- **v3.7.7**: 사용량 기준 병렬 작업, Orca 응답 읽기 보강, 마법사 모델·백업·스킬 화면 개선 / Usage-based parallel cards, sturdier Orca reads, clearer model, backup and skill steps
- **v3.7.6**: 처음 설치 확인, 모델 직접 선택, 절약형 Haiku 우선 / Setup checks, explicit model choices, Haiku-first economy
- **v3.7.5**: ZIP 팩 업데이트, 한글 안내, Orca 1.4.318 배정 수정 / ZIP pack updates, Korean texts, Orca 1.4.318 dispatch fixes
- **v3.7.4**: Orca 1.4.315 배정 형식 호환, Claude Sonnet·Opus 5.6 / Orca 1.4.315 dispatch format, Claude Sonnet and Opus 5.6
- **v3.7.3**: 계정 전환, 승인, 검수·백업 편집, 배정 연속성 / Account conversion, approvals, reviewer and backup edits, continuity
- **v3.7.2**: 추가 트랙과 스킬 구분 / Extra tracks and skill categories
- **v3.7.1**: 새 주 버전 갱신 안내 / Major update handoff
