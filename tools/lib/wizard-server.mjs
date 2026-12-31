import {packService} from './skill-pack-check.mjs';
import {Worker} from 'node:worker_threads';
import {observationBytes} from './probe-run.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import * as io from './engine-io.mjs';
import * as engine from './engine.mjs';
import { readLiveSkillCatalog } from './pin.mjs';
import { withIntros } from './skill-intro.mjs';
import { renumberTrackIds, secondaryRows } from './tracks.mjs';
import * as upd from './update-check.mjs';
import { spawnCliSync, driveAbs, SENDER } from './winexec.mjs';
import { convertedFinding, mergePins } from './accounts.mjs';
import * as sf from './skill-folders.mjs';
import * as rt from './mode-runtime.mjs';

// Orca CLI launch: on Windows resolved by winexec.mjs (PATH x PATHEXT, no current directory, npm wrappers run directly, other wrappers skipped)
const cliSpawn=(cmd,args,o)=>process.platform==='win32'?spawnCliSync(cmd,args,o):spawnSync(cmd,args,o);
const presets={balanced:'균형형',economy:'절약형','max-performance':'최대 성능형'};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const ok=(status,data,findings=[])=>({status,exitCode:0,findings,data});
const failure=(r)=>({status:r.packError?'ERROR':'USAGE',exitCode:r.packError?70:64,findings:[r.packError??{class:'ERROR',code:r.code??'E00.usage',message:r.usage}],data:null});
// v3.7.5 wizard texts. The page shows f.ko (KR) or f.en (EN, only when the message itself carries Korean) and falls back to f.message.
// Added while a response is written, so the engine, the CLI, sealed plans and f.message never change. Never throws.
const NAMES=new Map(Object.entries({implementation:'구현',planning:'기획',art:'아트',owner:'담당',stageReviewer:'단계 검수',finalQa:'최종 QA',artCorrection:'2D 아트 보정',
  primary:'기본',backup:'백업',claude:'Claude',codex:'Codex',antigravity:'Antigravity'}));
const nm=v=>NAMES.get(v)??String(v??'');
const REPROBE=' 1단계의 모델 다시 확인을 눌러 주세요.';
const KO=new Map(Object.entries({
  'B1':x=>x.p+': 이 PC에서 확인한 기록이 없습니다.'+REPROBE,
  'B1.cli':x=>x.p+(x.m.endsWith('missing')?': 프로그램이 설치되어 있지 않습니다. 설치한 뒤':': 프로그램 설치 여부를 확인하지 못했습니다. 실행되는지 확인한 뒤')+REPROBE,
  'B1.login':x=>x.p+(x.m.endsWith('missing')?': 로그인이 필요합니다. 터미널에서 로그인한 뒤':': 로그인 상태를 확인하지 못했습니다. 로그인되어 있는지 확인한 뒤')+REPROBE,
  'B1.account':x=>x.p+': 확인한 계정이 이 설정의 계정과 다릅니다. 사용할 계정으로 로그인한 뒤'+REPROBE,
  'B2':'선택한 모델을 사용할 수 없습니다. 2단계에서 모델과 강도를 확인해 주세요.',
  'B2.pool-empty':x=>x.p+': 사용할 수 있는 모델이 없습니다. 위 안내에서 모델을 직접 고르거나 이 회사를 제외해 주세요.',
  'B2.pool-full':x=>x.p+': 허용한 모델이 이미 8개입니다. 2단계에서 하나를 끄거나 이미 켠 모델을 골라 주세요.',
  'B2.pool-unranked':x=>x.p+': 켜 둔 모델이 모두 추천 순위에 없어 자동으로 배정할 수 없습니다. 2단계에서 다른 모델을 켜거나 3단계에서 직접 지정해 주세요.',
  'B2.pool-range':x=>x.at+'배정이 2단계에서 켠 모델·강도 범위를 벗어났습니다. 다른 모델이나 강도를 골라 주세요.',
  'B2.backup-cap':x=>x.at+'상한 안에서 쓸 수 있는 모델이 없습니다. 4단계에서 상한을 올리거나 백업 회사를 바꿔 주세요.',
  'B3':x=>x.at+'필요한 기능을 이 회사의 도구에서 찾지 못했습니다. 3단계에서 다른 회사를 골라 주세요.',
  'B3.router':'router 스킬을 찾을 수 없습니다. 5단계에서 router를 켜고 1단계에서 스킬 팩 설치 상태를 확인해 주세요.',
  'B4':'모드 폴더에 GMMP가 만들지 않은 항목이 있어 덮어쓰지 않고 멈췄습니다. 1단계에서 다른 모드 ID를 쓰거나 폴더를 확인해 주세요.',
  'B4.entry-foreign':'모드 입구 스킬 자리에 다른 항목이 있습니다. 그 항목을 다른 곳으로 옮긴 뒤 미리보기를 새로고침해 주세요.',
  'B4.gm3-pack':'배포본 검증에 실패했습니다. 승인된 배포본의 위치와 무결성을 확인해 주세요.',
  'B4.mode-id-collision':'같은 모드 ID를 이미 다른 모드가 쓰고 있습니다. 1단계에서 모드 ID를 바꿔 주세요.',
  'B4.mode-skill-foreign':'모드 폴더 안의 스킬 파일이 GMMP가 쓴 파일이 아닙니다. 내용을 바꾸지 말고 모드 폴더 밖으로 옮긴 뒤 미리보기를 새로고침해 주세요.',
  'B4.mode-skill-link':'모드 폴더 안의 스킬 자리에 링크나 다른 항목이 있습니다. 공유 폴더는 그대로 두고 그 항목만 모드 폴더 밖으로 옮긴 뒤 미리보기를 새로고침해 주세요.',
  'B4.reserved-name':'이 모드 ID는 기본 스킬 이름과 겹칩니다. 1단계에서 다른 모드 ID를 입력해 주세요.',
  'B4.trigger-collision':'같은 호출어를 다른 모드가 쓰고 있습니다. 1단계에서 호출어를 바꿔 주세요.',
  'B5':'설치 계획이 승인한 내용과 맞지 않아 적용하지 않았습니다. 미리보기를 새로고침해 주세요.',
  'E00':'설정 파일의 형식이 맞지 않습니다. 기존 설정으로 되돌리거나 마법사를 다시 열어 주세요.',
  'E00.config-version':'예전 버전의 설정이라 그대로 쓸 수 없습니다. 새 설정으로 다시 만들어 주세요.',
  'E00.observations-schema':'도구 확인 기록의 형식이 맞지 않습니다.'+REPROBE,
  'E01':'설정에 없는 회사를 가리키는 항목이 있습니다. 1단계의 회사 선택과 3단계의 담당을 확인해 주세요.',
  'E01.backup-self':'기본 회사와 백업 회사가 같습니다. 서로 다른 회사를 골라 주세요.',
  'E01.track-id':'추가 트랙의 ID가 겹치거나 쓸 수 없는 이름입니다. 3단계에서 트랙을 지우고 다시 추가해 주세요.',
  'E02':'비어 있는 모델 배정이 있습니다. 3단계에서 모델과 강도를 지정해 주세요.',
  'E02.pool-duplicate':x=>x.p+': 같은 모델이 두 번 들어 있습니다. 2단계에서 모델 선택을 확인해 주세요.',
  'E05':x=>x.at+'보조 도구의 회사가 담당 또는 백업 회사와 같습니다. 다른 회사를 골라 주세요.',
  'E06':'아트 보정 모델이 아트 담당 모델과 같습니다. 새 세션으로 나눠 실행합니다.',
  'E07':'스킬 폴더 경로를 사용할 수 없습니다. 5단계에서 폴더 경로를 확인해 주세요.',
  'E07.managed-account':'스킬 폴더에 연결된 계정이 설정의 계정과 다릅니다. 5단계에서 폴더를 확인해 주세요.',
  'E08':'선택한 외부 스킬 중 목록에 없는 것이 있습니다. 5단계에서 스킬 선택을 확인해 주세요.',
  'E08.pin-sha':'외부 스킬 목록 확인 번호가 배포판과 다릅니다. 마법사를 다시 열어 주세요.',
  'E09':'선택한 게임 엔진의 스킬이 목록에 없습니다. 스킬 팩 상태를 확인해 주세요.',
  'E10':'만들어질 지침 파일이 최대 크기를 넘습니다. 추가 트랙이나 개인 스킬을 줄여 주세요.',
  'E11':'지침 파일의 문자 형식이 맞지 않습니다. 배포판을 다시 받아 주세요.',
  'E13':'모드 파일 자리에 폴더나 링크 같은 다른 항목이 있습니다. 그 항목을 옮긴 뒤 미리보기를 새로고침해 주세요.',
  'E14':'추천 순위에 직접 넣은 모델 정보가 맞지 않습니다. 기존 설정으로 되돌리거나 모델을 다시 골라 주세요.',
  'E15':'배포판 파일이 손상되었습니다. 배포판을 다시 받아 주세요.',
  'E17':'백업을 직접 지정한 칸이 지금 설정과 맞지 않습니다. 4단계에서 백업 설정을 확인해 주세요.',
  'E18':'일괄 규칙을 이해하지 못했습니다. 예: 담당 백업 상한 = 높음',
  'E18.rule-no-match':'일괄 규칙에 맞는 백업 칸이 없습니다. 분야나 난이도 조건을 확인해 주세요.',
  'E18.rule-target':'일괄 규칙은 백업 칸에만 쓸 수 있습니다. 규칙의 대상을 확인해 주세요.',
  'E18.rule-model-unknown':'일괄 규칙의 모델을 찾지 못했습니다. 2단계에서 켠 모델 이름을 써 주세요.',
  'E18.rule-model-ambiguous':'일괄 규칙의 모델 이름이 여러 모델과 맞습니다. 모델 이름을 더 자세히 써 주세요.',
  'E20':'다른 설치나 복구 작업이 진행 중입니다. 끝난 뒤 다시 시도해 주세요.',
  'E20.stale-lock':'중단된 설치 작업의 잠금이 남아 있습니다. 에이전트 세션에 복구를 맡겨 주세요.',
  'E21':'끝나지 않은 이전 설치 기록이 있습니다. 먼저 되돌리기를 실행해야 합니다. 에이전트 세션에 복구를 맡겨 주세요.',
  'E22':'이전 설치 기록을 읽을 수 없습니다. 파일을 지우지 말고 에이전트 세션에 복구를 맡겨 주세요.',
  'E30':'미리보기 이후 설정이나 폴더가 바뀌어 적용하지 않았습니다. 미리보기를 새로고침해 주세요.',
  'E31':'설치용 임시 파일이 승인한 내용과 달라 적용하지 않았습니다. 미리보기를 새로고침해 주세요.',
  'E40':'되돌리는 중 다른 작업이 바꾼 항목을 발견해 그대로 보존했습니다. 에이전트 세션에 확인을 맡겨 주세요.',
  'E41':'설치 중 오류가 나서 이전 상태로 되돌렸습니다. 다른 프로그램이 폴더를 쓰고 있지 않은지 확인한 뒤 다시 시도해 주세요.',
  'E41.failure':'설치 중 오류가 발생했습니다. 아래 복구 안내를 함께 확인해 주세요.',
  'E42':x=>'파일을 읽거나 쓰지 못했습니다'+x.os+'. 다른 프로그램이 파일을 쓰고 있지 않은지 확인한 뒤 다시 시도해 주세요.',
  'E43':'되돌리기를 끝내지 못했습니다. 파일을 직접 지우지 말고 에이전트 세션에 복구를 맡겨 주세요.',
  'E60':'화면과 마법사의 연결 정보가 맞지 않습니다. 마법사를 다시 열어 주세요.',
  'E60.closing':'마법사가 종료되는 중입니다. 필요하면 다시 열어 주세요.',
  'E60.request':'입력한 값을 처리할 수 없습니다. 값을 확인한 뒤 다시 시도해 주세요.',
  'E61':'요청을 처리하지 못했습니다. 미리보기를 새로고침해 주세요.',
  'E61.approve':'승인 정보가 이 계획과 맞지 않아 설치하지 않았습니다. 미리보기를 새로고침해 주세요.',
  'E61.display-mismatch':'화면에 표시된 내용이 이 계획과 맞지 않아 설치를 막았습니다. 미리보기를 새로고침해 주세요.',
  'E61.install-busy':'설치가 진행 중입니다. 끝난 뒤 다시 시도해 주세요.',
  'E61.plan-consumed':'이미 사용한 계획입니다. 미리보기를 새로고침해 주세요.',
  'E61.cards-active':'진행 중인 gm3 카드가 있어 멈췄습니다. 카드를 마치고 그 작업자 세션을 닫은 뒤 다시 눌러 주세요. 바꾼 설정은 그대로 있습니다.',
  'E61.cards-unknown':'진행 중인 gm3 카드가 있는지 Orca에서 확인하지 못해 멈췄습니다. 잠시 뒤 다시 눌러 주세요. 바꾼 설정은 그대로 있습니다.',
  'E61.plan-not-ready':'해결할 오류가 남아 있어 설치할 수 없습니다. 빨간 항목을 먼저 해결해 주세요.',
  'E61.plan-superseded':'더 새로운 미리보기가 있습니다. 미리보기를 새로고침해 주세요.',
  'E61.plan-tampered':'임시 계획 파일이 바뀌어 설치하지 않았습니다. 미리보기를 새로고침해 주세요.',
  'E61.refresh-busy':'모델을 다시 확인하는 중입니다. 끝난 뒤 다시 시도해 주세요.',
  'E61.staging-acl':'임시 폴더의 접근 권한을 설정하지 못했습니다. 폴더 권한을 확인한 뒤 다시 시도해 주세요.',
  'E61.staging-scope':'임시 폴더로 쓸 수 있는 위치를 찾지 못했습니다. 마법사를 다시 열어 주세요.',
  'E62':'스킬 팩 정보가 바뀌었습니다. 버전을 다시 확인한 뒤 시도해 주세요.',
  'E63':'업데이트 정보가 바뀌었습니다. 다시 확인을 누른 뒤 시도해 주세요.',
  'E63.update-no-git':'이 폴더는 git으로 받은 폴더가 아니어서 여기서 바로 업데이트할 수 없습니다.',
  'E64':'다시 확인하지 못했습니다. 기존 정보와 설치 계획은 그대로입니다. 잠시 뒤 다시 시도해 주세요.',
  'E99':'마법사 내부 오류가 발생했습니다. 마법사를 다시 열어 주세요.',
  'I03':x=>x.at+'최종 QA는 정해진 난이도에서만 실행됩니다.',
  'I04':x=>x.at+'최종 QA가 비어 있어 단계 검수 담당이 새 세션으로 대신합니다.',
  'I05':'2D 아트 보정을 쓰지 않습니다. 필요한 때에 진행 여부를 묻습니다.',
  'I06':x=>x.p+': 켜 둔 모델 중 이 PC에서 확인하지 못한 것이 있습니다: '+x.list,
  'I07':'설정 파일의 자동 계산 값은 쓰지 않고 다시 계산했습니다.',
  'I08':x=>x.p+': 추천 순위에 없어 꺼 둔 모델이 있습니다: '+x.list,
  'I10':'진행 지침이 권장 크기에 맞게 정리되었습니다. 설치에는 영향이 없습니다.',
  'I11':'백업 설정(상한·직접 지정)이 적용되었습니다.',
  'I20':'다른 파일이 들어 있는 폴더는 지우지 않고 남겨 두었습니다.',
  'I21':'다른 모드가 함께 쓰는 링크는 남겨 두었습니다.',
  'I21.shared-link-kept':'다른 모드가 쓰거나 다른 모드의 기록을 읽을 수 없어 바로가기를 남겨 두었습니다.',
  'I21.reclaim-unsupported-link':'꺼 둔 외부 스킬의 바로가기 중 안전하게 지울 수 있는지 확인하지 못한 것은 남겨 두었습니다.',
  'I22':'선택한 개인·시스템 스킬의 적용 상태입니다. 자세한 내용은 설치 상세 내역에 있습니다.',
  'I22.external-reclaim':'꺼 둔 외부 스킬의 바로가기를 지웁니다. 스킬 원본은 그대로 두며, 되돌리면 바로가기도 다시 생깁니다.',
  'I22.skill-limited':'이 Claude 세션 폴더에만 있는 스킬이 있습니다. 이름만 안내하고 연결하지 않습니다.',
  'I22.skill-system':'선택한 스킬은 시스템 스킬이라 시스템 스킬 스위치를 따릅니다.',
  'I23':x=>x.m,
  'I30':'설치는 끝났지만 임시 파일 일부를 지우지 못했습니다.',
  'I61':'일부 이전 임시 파일을 정리하지 못했습니다. 설치에는 영향이 없습니다.',
  'I64':'일부 정보를 확인하지 못했습니다.',
  'I64.claude-settings-missing':'Claude 설정 파일이 없어 기본 모델만 확인했습니다.',
  'W1':x=>x.at+(x.at?'':x.p+': ')+'도구 권한을 직접 확인하지 못했습니다. 설치는 할 수 있습니다.',
  'W2':'개발사가 겹치는 역할이 있어 새 세션으로 나눠 실행합니다.',
  'W2.overlap':x=>x.at+'다른 역할과 개발사가 겹쳐 새 세션으로 나눠 실행합니다.',
  'W2.unknown':'개발사를 알 수 없는 모델이 있어 새 세션으로 나눠 실행합니다.',
  'W2.single-vendor':'모든 역할이 같은 개발사 모델이라 새 세션으로 나눠 실행합니다.',
  'W2.art-two-maker':'아트 담당과 보정의 개발사가 달라 독립 검수를 새 세션으로 진행합니다.',
  'W2.correction-developer':'아트 보정과 아트 담당의 개발사가 같아 새 세션으로 나눠 실행합니다.',
  'W3':x=>x.at+'백업 회사가 없는 역할이 있습니다. 한도에 걸리면 기다려야 할 수 있습니다.',
  'W4':'스킬 폴더에 확인할 항목이 있습니다. 기존 항목은 바꾸지 않습니다.',
  'W4.missing':'외부 스킬 일부가 스킬 폴더에 없습니다.',
  'W4.foreign':'스킬 자리에 다른 항목이 있어 그대로 두었습니다.',
  'W4.drift':'설치된 스킬이 기준 버전과 다릅니다.',
  'W4.drift-inconclusive':'설치된 스킬을 읽지 못해 기준 버전과 비교하지 못했습니다.',
  'W4.skill-lock':'스킬 설치 기록을 확인하지 못해 관련 링크를 그대로 두었습니다.',
  'W4.skill-missing':'선택한 개인 스킬을 폴더에서 찾지 못했습니다.',
  'W4.skill-name':'모드 스킬과 이름이 같은 스킬은 연결하지 않습니다. 쓰려면 스킬 폴더 이름을 바꿔 주세요.',
  'W4.skill-root':'추가한 스킬 폴더 일부를 읽지 못했습니다. 5단계에서 경로를 확인해 주세요.',
  'W5':'권장 범위를 벗어난 항목이 있습니다. 설치는 할 수 있습니다.',
  'W5.extra-pool':'추가 트랙의 모델이 2단계에서 켠 범위를 벗어났습니다. 설치는 할 수 있습니다.',
  'W5.unregistered':x=>x.p+': 추천 순위에 없는 모델은 자동 배정에서 빠집니다: '+x.list,
  'W5.playbook-bytes':'진행 지침이 권장 크기보다 큽니다. 설치는 진행됩니다. 추가 트랙의 이름과 범위 문구를 줄여 주세요.',
  'W5.playbook-shortened':'진행 지침이 길어 추가 트랙 설명을 줄였습니다. 개인 스킬이나 추가 트랙을 줄이면 모두 표시됩니다.',
  'W5.skill-bytes':'작업자용 스킬이 권장 크기보다 큽니다. 설치는 진행됩니다. 필요 없는 개인·시스템 스킬을 꺼 주세요.'
}));
const BILINGUAL=new Set(['B1.account','B3.router','B4.mode-skill-foreign','B4.mode-skill-link','E22.journal-unreadable','I21.shared-link-kept','I21.reclaim-unsupported-link','I22.external-reclaim','W4.skill-lock','W5.playbook-bytes','W5.skill-bytes']);
// v3.7.8: texts about project-only skill folders
for(const [code,text] of Object.entries(sf.FINDINGS_KO))KO.set(code,text);
for(const code of sf.FINDINGS_BILINGUAL)BILINGUAL.add(code);
const EN_ONLY=new Map([['E01.backup-self','The primary and backup providers are the same. Choose a different backup provider.'],
  ['E17','A backup set by hand does not fit the current settings. Check the backups in step 4.'],['B4.gm3-pack','Release verification failed. Check the location and integrity of the approved release.'],
  ['E61.cards-active','A gm3 card is still open. Finish it and close its worker session, then try again. Your settings are kept.'],['E61.cards-unknown','Orca did not say whether a gm3 card is open. Try again in a moment. Your settings are kept.'],
  ['I23.claude-account-converted','The fixed Claude account was removed. Workers run with the account Orca selects. Links in the previous account folder are left as they are.']]);
export function findingKo(f){
  const code=String(f.code),m=String(f.message??'').split(/[\r\n]/)[0].slice(0,300);
  const t=KO.get(code)??KO.get(code.split('.')[0]);
  if(t===undefined)return '확인이 필요한 항목입니다.'+(m&&m!==code?' 원문: '+m:'');
  if(typeof t==='string')return t;
  const tail=m.indexOf(': ',m.indexOf(':')+1),os=/\bE[A-Z]{3,}\b/.exec(m);
  const at=[f.track,f.role,Array.isArray(f.tiers)?f.tiers.join('·'):'',f.route].filter(Boolean).map(nm).join(' ');
  return t({m,p:nm(/^[\w-]+(?=:)/.exec(m)?.[0]??'AI 도구'),at:at&&at+': ',list:m.slice(tail<0?m.indexOf(':')+1:tail+2).trim(),os:os?' ('+os[0]+')':''});
}
function localized(f){
  if(!object(f)||typeof f.code!=='string')return f;
  const cut=BILINGUAL.has(f.code)?String(f.message).search(/ \/ (?=[가-힣])/):-1,en=EN_ONLY.get(f.code)??EN_ONLY.get(f.code.split('.')[0])??(cut>0?f.message.slice(0,cut):undefined);
  return {...f,ko:findingKo(f),...(en?{en}:{})};
}
// v3.7.5 display order of model ids: the provider's own family, then version (new to old), tier (strong to weak), name. Never used for a pick:
// the page's tCf() picks by pickOrder (v3.7.7).
const FAMILY={claude:'claude',codex:'gpt',antigravity:'gemini'};
const TIER=['haiku','sonnet','opus','fable','luna','terra','sol','astra','carbon','hydrogen','neon'];
function modelKey(provider,id){
  const w=String(id).toLowerCase().split('-'),v=w.filter(x=>/^\d{1,3}(\.\d{1,3})*$/.test(x)).flatMap(x=>x.split('.').map(Number));
  return {id:String(id),family:w[0],own:w[0]===(Object.hasOwn(FAMILY,provider)?FAMILY[provider]:w[0])?0:1,v,tier:Math.max(...w.map(x=>TIER.indexOf(x)))};
}
const byVersion=(a,b)=>{for(let i=0;i<Math.max(a.v.length,b.v.length);i++){const d=(a.v[i]??-1)-(b.v[i]??-1);if(d)return d;}return 0;};
const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;
export function displayOrder(provider,ids){
  return [...new Set(ids)].map(id=>modelKey(provider,id)).sort((a,b)=>a.own-b.own||byVersion(b,a)||b.tier-a.tier||byId(a,b)).map(x=>x.id);
}
/** v3.7.7 (BL-4): the order the page picks by, weak to strong. The ladder decides for the models it names. Another model goes right behind the last
 *  model of its family with a lower tier, or with the same tier and an older version. Without a known tier or family it has no rank: it is left out,
 *  and the page uses it only when no ranked model is allowed. A placed model without a known tier keeps its place and ranks no other model.
 *  The order of ids never matters. */
export function pickOrder(provider,ladder,ids){
  const up=(a,b)=>a.tier-b.tier||byVersion(a,b)||byId(a,b),out=ladder.map(id=>modelKey(provider,id));
  for(const m of [...new Set(ids)].filter(id=>!ladder.includes(id)).map(id=>modelKey(provider,id))){
    const first=out.findIndex(x=>x.family===m.family&&x.tier>=0);
    if(m.tier<0||first<0)continue;
    const i=out.findLastIndex(x=>x.family===m.family&&x.tier>=0&&up(x,m)<0);
    out.splice(i<0?first:i+1,0,m);
  }
  return out.map(x=>x.id);
}
// v3.7.5 sender of the post-install notice: only the identity this process inherited from Orca, or the caller's own --from. An empty result means
// nothing is sent: without --from the Orca CLI may resolve the only terminal of the folder, which is another pane.
export function noticeSender(env,from){
  const id=(env.ORCA_AGENT_SESSION_ID||env.ORCA_SESSION_ID||'').trim(),own=[id&&'orca_session_id:'+id,(env.ORCA_TERMINAL_HANDLE||'').trim()].filter(v=>SENDER.test(v));
  if(from!==undefined)return SENDER.test(from)&&(!own.length||own.includes(from))?from:'';
  return own[0]??'';
}
// the caller's own address, never a target of its own notice: the inherited session, else the sender accepted above
export function ownAddress(env,from){
  return ((env.ORCA_AGENT_SESSION_ID||env.ORCA_SESSION_ID||'').trim()||noticeSender(env,from).replace(/^orca_session_id:/i,'')).toLowerCase();
}
// v3.8.0 the sessions that get the notice about a mode: those the session registry proves to have it, the coordinators of running gmmp workers, and the
// rule of v3.7.8, a title with the mode id. Never the own session, a terminal, a worker, the daily check, or a session whose record has ended or was
// made by another AI. Only reads. Without a usable registry or a whole list nothing is proven, and the other rules decide alone.
const GMMP_WORKER=/^gmmp \S+ \S+$/,DISPATCH_MODE='gm3'; // only the mode with this id has the dispatcher that starts such workers
/** One look at an answer of Orca beside the registry, for the two functions below. */
function survey({answer,takenAt,orcaHome,modeId,now=new Date()}){
  const mid=modeId.toLowerCase(),list=rt.readSnapshot(answer,{takenAt}),installed=rt.listInstalledModes(orcaHome)?.map(m=>m.modeId)??null;
  return {mid,list,installed,reg:rt.reconcileSessions({orcaHome,snapshot:list,installed,now,persist:false})};
}
export function modeTargets({answer,takenAt,orcaHome,modeId,selfId='',now=new Date()}){
  const {mid,list,installed,reg}=survey({answer,takenAt,orcaHome,modeId,now});
  // a coordinator without a record belongs to the dispatcher's mode, unless its pane had the mode in an earlier conversation
  const lead=rt.discoverParentCoordinatorSessions(reg).filter(s=>(s.modeId??DISPATCH_MODE)===mid&&s.reason!=='session-changed');
  const picked=new Set([...reg.sessions.filter(s=>s.state==='on'&&s.modeId===mid),...lead].map(s=>s.orcaSessionId).filter(Boolean));
  // an entry proves its own AI also in a list that was cut short
  const ended=ag=>reg.rows.some(r=>r.orcaSessionId===ag.orcaSessionId&&r.state==='ended')||rt.evaluateSession({session:ag,rows:reg.rows,snapshot:{...list,complete:true},installed,now}).rule===3;
  const targets=[],seen=new Set(),each=v=>Array.isArray(v)?v.filter(object):[];
  for(const wt of each(answer.result?.worktrees))for(const ag of each(wt.agents)){
    const nm=String(ag.conversationName||''),addr=String(ag.address||''),key=addr.toLowerCase();
    if(!addr||addr.startsWith('term_')||/^Orca orchestration brief /i.test(nm)||/일일 점검|daily check/i.test(nm)||GMMP_WORKER.test(ag.taskTitle))continue;
    if(selfId&&(key.includes(selfId)||String(ag.orcaSessionId||'').toLowerCase()===selfId))continue;
    if(!picked.has(ag.orcaSessionId)&&!nm.toLowerCase().includes(mid)||ended(ag)||seen.has(key))continue;
    seen.add(key);
    targets.push({addr,name:nm||addr,agent:ag.agentType||'',wt:wt.displayName||''});
  }
  return targets;
}
// v3.8.1: every open session that is no worker, for the list after an install. registered: only what the registry proves to have the mode. hints: the notice above
// goes there as well, for its title or its workers, which prove nothing. unregistered: all others that can be registered; nonRegistrable: the rest, with the reason.
// The page ticks only the first group. A worker is known by the
// title of its task (Orca gives one to every dispatched worker) or by the first words of its conversation, both read before the registry drops them. A row
// carries no prompt, reply or address; e-mail addresses and local paths in a name are cut out.
const WORKER_TALK=/^(?:Orca orchestration brief |You are a worker started by Orca\b)|일일 점검|daily check/i,CHAT=/^orca_session_id:/;
const shown=(v,n)=>{const s=[...String(v??'').slice(0,400).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu,' ').replace(/[^\s@<>]+@[^\s@<>]+/g,'…').replace(/(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|Users|root|mnt)\/)\S*/g,'…').replace(/\s+/g,' ').trim()];return s.length>n?s.slice(0,n-1).join('')+'…':s.join('');};
const WHY={'ambiguous-session':['같은 세션이나 창이 두 번 보여 등록할 수 없음','listed twice, cannot be registered'],'missing-session-id':['세션 번호가 없어 등록할 수 없음','no session number, cannot be registered'],'missing-pane-key':['창 정보가 없어 등록할 수 없음','no pane, cannot be registered'],
  'missing-agent-type':['어떤 AI인지 알 수 없어 등록할 수 없음','unknown AI, cannot be registered'],'missing-worktree-id':['작업 폴더를 알 수 없어 등록할 수 없음','unknown workspace, cannot be registered'],'registry-unusable':['등록 기록 파일을 쓸 수 없음','the session record cannot be used']};
function sessionRow({key,name,agentType,worktreeLabel,kind='chat',status=null,state='off',otherModeId=null,reason=null,canNotify=true}){
  const base=[nm(agentType??''),worktreeLabel].filter(Boolean).join(' · '),add=[otherModeId&&say('다른 모드 '+otherModeId+' 사용 중','in mode '+otherModeId+' now'),reason?say(...WHY[reason]):!canNotify&&say('알림을 받을 수 없음','cannot get a notice')].filter(Boolean);
  return {key,name:name||base||key,agentType,worktreeLabel,kind,status,state,otherModeId,reason,canRegister:!reason,canNotify,note:say([base,...add.map(x=>x.ko)].filter(Boolean).join(' · '),[base,...add.map(x=>x.en)].filter(Boolean).join(' · '))};
}
/** {list, rows: [{on, hint, row, session, addr}]}: row is for the page, the rest stays in this process. rows is null without a whole list. */
function openRows(at){
  const {mid,list,reg}=survey(at),self=at.selfId??'';
  if(!list.complete)return {list,rows:null};
  const told=new Set(modeTargets(at).map(t=>t.addr.toLowerCase())),closed=['corrupt','newer-schema'].includes(reg.status),rows=[],seen=new Set();let i=0;
  const twice=k=>v=>!!v&&reg.sessions.filter(s=>s[k]===v).length>1,id2=twice('orcaSessionId'),pane2=twice('paneKey');
  for(const wt of at.answer.result.worktrees)for(const ag of wt.agents??[]){
    const s=reg.sessions[i++],key=s.orcaSessionId??s.paneKey,raw=String(ag.address||''),name=String(ag.conversationName||'');
    if(!key||seen.has(key)||s.worker||ag.taskTitle||WORKER_TALK.test(name))continue;
    if(self&&(raw.toLowerCase().includes(self)||key.toLowerCase()===self))continue;
    seen.add(key);
    const on=s.state==='on'&&s.modeId===mid,reason=!s.orcaSessionId?'missing-session-id':!s.paneKey?'missing-pane-key':id2(s.orcaSessionId)||pane2(s.paneKey)?'ambiguous-session':!s.agentType?'missing-agent-type':!s.worktreeId?'missing-worktree-id':closed?'registry-unusable':null;
    rows.push({on,hint:!on&&told.has(raw.toLowerCase()),session:s,addr:raw,row:sessionRow({key,name:shown(name,60),agentType:s.agentType,worktreeLabel:shown(wt.displayName,40),kind:CHAT.test(raw)?'chat':'terminal',status:s.status,state:s.state,
      otherModeId:['on','pending'].includes(s.state)&&s.modeId!==mid?s.modeId:null,reason:on?null:reason,canNotify:CHAT.test(s.address??'')})});
  }
  return {list,rows};
}
const scanOf=(rows,error='orca_unavailable')=>{const of=f=>(rows??[]).filter(f).map(r=>r.row);return {available:!!rows,error:rows?null:error,registered:of(r=>r.on),hints:of(r=>r.row.canRegister&&r.hint),unregistered:of(r=>r.row.canRegister&&!r.on&&!r.hint),nonRegistrable:of(r=>!r.row.canRegister)};};
/** {available, error, registered, hints, unregistered, nonRegistrable}. Never throws: without a usable answer of Orca available is false and the lists are empty. */
export function classifyOpenSessions(at){
  try{return scanOf(openRows(at).rows,'snapshot_incomplete');}catch{return scanOf(null);}
}
const NO_SENDER=/^(?:no_active_sender_terminal|consumer_fenced|terminal_handle_stale|terminal_gone|terminal_not_found|runtime_source_\w+)$/;
function sendCode(r){
  let c;
  try{c=JSON.parse(r.stdout).error?.code;}catch{}
  c??=/^error: (\w+):/m.exec(r.stderr||'')?.[1]??r.error?.code;
  return /^\w{1,60}$/.test(c??'')?String(c).toLowerCase():'unknown';
}
function noticeText({modeId,sent,failed,external,subject,body,lead=[]}){
  const names=sent.map(x=>x.name+(x.messageId?' ('+x.messageId+')':'')).join(', '),n=failed.length,code=failed[0]?.error;
  const to=failed.map(x=>x.addr).filter(v=>/^[\w:.-]{1,200}$/.test(v));
  const ko=lead.map(x=>x.ko),en=lead.map(x=>x.en);
  if(sent.length){ko.push(sent.length+'개 세션에 발송 완료: '+names);en.push('Sent to '+sent.length+' session(s): '+names);}
  if(external){
    ko.push('이 마법사에는 보내는 쪽으로 쓸 Orca 세션이 없어 알림을 직접 보낼 수 없습니다. 설치는 정상적으로 끝났습니다. 아래 문구를 복사해 Orca 대화창에 붙여 넣으면 그 세션이 대신 보냅니다.');
    en.push('This wizard has no Orca session of its own to send from, so it cannot send the notice. The installation is complete. Copy the text below into an Orca chat and that session will send it for you.');
  }else if(n){
    ko.push(n+'곳은 전달을 확인하지 못했습니다 ('+code+'). 아래 문구를 복사해 Orca 대화창에 붙여 넣으면 그 세션이 대신 보냅니다.');
    en.push('Delivery to '+n+' session(s) could not be confirmed ('+code+'). Copy the text below into an Orca chat and that session will send it for you.');
  }
  if(!ko.length){ko.push('현재 열려 있는 다른 '+modeId+' 대화 세션이 없습니다.');en.push('No other open '+modeId+' sessions found.');}
  const data='\n\nto:\n'+to.join('\n')+'\n\nsubject:\n'+subject+'\n\nbody:\n'+body;
  return {note:{ko:ko.join(' '),en:en.join(' ')},copy:to.length?{
    ko:'Orca에 열린 '+modeId+' 세션에 업데이트 알림을 보내 줘. 아래 to의 주소마다 orca orchestration send --type status를 한 번씩 실행하고 subject와 body는 그대로 써 줘. 보내는 쪽은 지금 이 세션이어야 하니 --from에 다른 창의 핸들을 넣지 마. 실패한 주소는 다시 보내지 말고 알려 줘.'+data,
    en:'Send an update notice to the open '+modeId+' sessions in Orca. For each address under to, run orca orchestration send --type status once and use the subject and body as they are. The sender must be this session, so never pass another pane\'s handle to --from. Do not retry an address that fails; report it to me.'+data}:null};
}
// v3.7.7 (BL-3) texts of the cell window; the page file is close to its size limit
const TEXTS={unsaved:{ko:'아직 저장되지 않았습니다. 이 모델에서 쓸 강도를 누르면 저장됩니다.',en:'Not saved yet. Pick an effort for this model to save it.'},
  discard:{ko:'저장하지 않고 닫기',en:'Close without saving'},
  // v3.8.1: efforts a model does not have (steps 1 to 4), and the open sessions of step 6
  bad:{ko:' · 미지원',en:' · unsupported'},badTip:{ko:'이 모델이 지원하지 않는 강도라 배정에 쓰이지 않습니다. 누르면 빠지고 다시 고를 수 없습니다.',en:'This model does not have this effort, so no assignment uses it. Click to remove it; it cannot be picked again.'},
  clean:{ko:'미지원 강도 정리',en:'Remove unsupported efforts'},top:{ko:'최대 ',en:'up to '},most:{ko:'추론 강도 최대 ',en:'Efforts up to '},unknown:{ko:'이 PC에서 확인되지 않음',en:'not seen on this PC'},
  open:{title:{ko:'열려 있는 세션',en:'Open sessions'},on:{ko:'이미 등록된 세션',en:'Already registered'},hint:{ko:'추정 후보: 이 모드를 쓰는 듯하지만 등록 기록 없음',en:'Likely: seems to use this mode, no record'},no:{ko:'등록할 수 없는 세션',en:'Cannot be registered'},off:{ko:'미등록 열린 세션',en:'Open, not registered'},
    intro:{ko:'체크한 세션에만 알림을 보내며 진행 중인 작업은 멈추지 않습니다. 등록 기록이 없는 세션은 체크하면 이 모드에 등록됩니다.',en:'Only ticked sessions get the notice, and running work is not interrupted. Ticking a session without a record registers it for this mode.'},
    none:{ko:'열려 있는 다른 세션이 없습니다. 새로 여는 세션에는 자동으로 적용됩니다.',en:'No other open sessions. New sessions use the new version by themselves.'},
    lost:{ko:'Orca에서 열린 세션 목록을 가져오지 못했습니다. 설치는 정상적으로 끝났습니다. Orca가 켜져 있는지 확인한 뒤 다시 스캔해 주세요.',en:'Could not read the open sessions from Orca. The installation is complete. Check that Orca is running and scan again.'},
    all:{ko:'전체 선택',en:'Select all'},clear:{ko:'선택 해제',en:'Clear'},scan:{ko:'다시 스캔',en:'Scan again'},busy:{ko:'처리 중...',en:'Working...'},
    both:{ko:'선택한 세션 등록 및 알림 보내기',en:'Register and notify selected sessions'},send:{ko:'선택한 세션에 알림 보내기',en:'Notify selected sessions'}}};
const domain=(code,message)=>failure(code==='E61.staging-scope'?{usage:message,code}:{packError:{code,class:'ERROR',message}});
const refuse=(httpCode,code,allow)=>{throw Object.assign(Error(code),{httpCode,code,allow});};
const requireShape=v=>{if(!v)refuse(400,'E60.request');};
const keys=(o,allowed)=>object(o)&&Object.keys(o).every(k=>allowed.includes(k));
const equal=(a,b)=>crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function context(base,args){
  const x=io.inputsFromValues({...args,base});
  if(!x.schemas)return {error:failure(x)};
  return {...x,pin:x.pl.pin,bl:x.pl.bl,scopeFindings:io.scopeProbe(x.C.homes.allowlist,x.pl.pin)};
}
// v3.7.6 model choices: when a company has none of the models a preset or a loaded config needs, the page names the company and offers the models seen on
// this PC, or leaving the company out. Nothing here picks a model: a value changes only for the company and the model of the user's click.
const say=(ko,en)=>({ko,en});
const RANK=['low','medium','high','xhigh','max'];
const PRESET_EN={balanced:'Balanced',economy:'Economy','max-performance':'Max Performance'};
/** Ranked models of p with an effort seen on this PC, as {model,effort} pairs. */
function usable(C,O,bl,p){
  const c=structuredClone(C);
  c.providers[p].allowedPool=(bl.ladders[p]??[]).map(({model,efforts})=>({model,efforts}));
  return engine.elig(c,O,bl,p);
}
/** Every place of a config that stores a model of p: role cells, correction, delegates, backup overrides, extra tracks. */
function storedCells(C,p){
  const out=[],walk=x=>{
    if(Array.isArray(x))return x.forEach(walk);
    if(!object(x))return;
    if(x.provider===p)out.push(...[x,...Object.values(x.cells??{})].filter(c=>c?.model));
    Object.values(x).forEach(walk);
  };
  walk([C.tracks,C.artCorrection,C.toolDelegates,C.backupPolicy,C.art3d,C.audioProduction,C.customTracks]);
  return out;
}
function choice(C,O,bl,p,ko,en){
  const name=nm(p),models=displayOrder(p,usable(C,O,bl,p).map(x=>x.model)),drop=Object.keys(C.providers).length>1;
  const act=models.length?drop?say('쓸 모델을 직접 고르거나 이 회사를 제외해 주세요.','Pick a model yourself or exclude this provider.'):say('쓸 모델을 직접 골라 주세요.','Pick a model yourself.')
    :drop?say('이 회사를 제외하거나, 설치와 로그인을 확인한 뒤 모델 다시 확인을 눌러 주세요.','Exclude this provider, or check its CLI and sign-in and press Check models again.')
    :say('설치와 로그인을 확인한 뒤 모델 다시 확인을 눌러 주세요.','Check its CLI and sign-in, then press Check models again.');
  return {provider:p,models,text:say(name+': '+ko+' 모델을 자동으로 바꾸지 않습니다. '+act.ko,name+': '+en+' No model is replaced automatically. '+act.en),
    use:models.length?say('고른 모델 사용','Use this model'):null,drop:drop?say(name+' 제외','Exclude '+name):null};
}
const EFFORT_KO={low:'낮음',medium:'중간',high:'높음',xhigh:'매우 높음',max:'최대'};
/** v3.7.6 (OBS-1): a preset model that is on this PC, but at none of the efforts the preset uses, is never called missing. */
function presetChoices(C,O,bl,preset,providers){
  return Object.entries(providers??{}).filter(([,x])=>x.status==='empty').map(([p,x])=>{
    const here=new Set(x.omitted.filter(o=>o.reason==='no-preset-effort'||o.reason==='no-efforts').map(o=>o.model));
    const want=[...new Set(x.omitted.map(o=>o.model))].filter(m=>!here.has(m)).join(', '),seen=[...here].join(', ');
    const lack=RANK.filter(e=>x.omitted.some(o=>o.effort===e)),at=f=>lack.length?'('+lack.map(f).join(', ')+')':'',ko=[],en=[];
    if(want||!seen){
      ko.push(presets[preset]+' 프리셋의 모델'+(want&&'('+want+')')+'을 이 PC에서 확인하지 못했습니다.');
      en.push('the models of the '+PRESET_EN[preset]+' preset'+(want&&' ('+want+')')+' were not found on this PC.');
    }
    if(seen){
      ko.push((want?'같은 프리셋의 다른 모델':presets[preset]+' 프리셋의 모델')+'('+seen+')은 이 PC에 있지만 프리셋이 쓰는 강도'+at(e=>EFFORT_KO[e])+'로는 확인되지 않았습니다.');
      en.push((want?'Other models of the preset':'the models of the '+PRESET_EN[preset]+' preset')+' ('+seen+') are on this PC, but were not confirmed at the efforts the preset uses'+(lack.length?' '+at(e=>e):'')+'.');
    }
    return choice(C,O,bl,p,ko.join(' '),en.join(' '));
  });
}
/** v3.7.7 (BL-5): the 2D correction names one company for the work and for its backup. The page shows this text in the backup row. */
function artClash({artCorrection:a},eligible){
  if(!a?.backup||a.backup!==a.provider)return null;
  const name=nm(a.provider),others=Object.keys(eligible).filter(p=>p!==a.provider&&eligible[p].length).map(nm).join(', ');
  return others?say('담당 회사와 백업 회사가 같아('+name+') 백업이 작동하지 않습니다. 아래에서 다른 백업 회사('+others+')를 고르거나 "없음"을 눌러 백업을 해제해 주세요.',
      name+' is both the owner and the backup, so the backup does not work. Choose another backup provider below ('+others+') or press "None" to clear it.')
    :say('담당 회사와 백업 회사가 같은데('+name+') 백업으로 쓸 수 있는 다른 회사가 없습니다. "없음"을 눌러 백업을 해제해 주세요. 다른 회사를 쓰려면 1단계에서 회사를, 2단계에서 모델을 켜 주세요.',
      name+' is both the owner and the backup, and no other provider can be used as a backup. Press "None" to clear it. To use another provider, turn it on in step 1 and allow a model in step 2.');
}
const modelsOf=(...lists)=>new Set(lists.flat().map(x=>x.model));
function draftChoices(C,O,bl,{blocked,findings,eligible}){
  return !blocked?[]:Object.keys(C.providers).flatMap(p=>{
    const seen=modelsOf(usable(C,O,bl,p),eligible[p]),lost=[...modelsOf(storedCells(C,p))].filter(m=>!seen.has(m));
    if(!lost.length&&!findings.some(f=>f.code==='B2.pool-empty'&&f.message.startsWith(p+': ')))return [];
    const list=lost.length?'('+lost.join(', ')+')':'';
    return [choice(C,O,bl,p,'설정에 있는 모델'+list+'을 이 PC에서 확인하지 못했습니다.','the configured models'+(list&&' '+list)+' were not found on this PC.')];
  });
}
/** The user's pick for a loaded config: only values of that company whose model is not seen here move to the picked model, at the nearest effort. */
function pickModels(C,O,bl,manual){
  const draft=structuredClone(C);
  for(const [p,model] of Object.entries(manual)){
    const all=usable(draft,O,bl,p),efforts=all.filter(x=>x.model===model).map(x=>x.effort),seen=modelsOf(all,engine.elig(draft,O,bl,p));
    if(!efforts.length)return {error:p+': '+model+' is not observed'};
    const pool=draft.providers[p].allowedPool??=[],row=pool.find(x=>x.model===model);
    if(!row&&pool.length>=8){ // the config schema allows 8: only an entry that is not visible here makes room, a visible one is never dropped
      const i=pool.findIndex(x=>!seen.has(x.model));
      if(i<0)return {code:'B2.pool-full',error:p+': 8 models are already allowed; turn one off in step 2 or pick one of them'};
      pool.splice(i,1);
    }
    const kept=row?efforts.filter(e=>row.efforts.includes(e)):[],allowed=kept.length?kept:efforts;
    if(row)row.efforts=allowed;else pool.push({model,efforts:allowed});
    const near=e=>allowed.reduce((a,b)=>Math.abs(RANK.indexOf(b)-RANK.indexOf(e))<Math.abs(RANK.indexOf(a)-RANK.indexOf(e))?b:a);
    for(const c of storedCells(draft,p))if(!seen.has(c.model)){c.model=model;c.effort=near(c.effort);}
  }
  return {draft};
}
/** Setup checks (read-only, no program is started, no path or account is shown). Levels are the page's notice classes. */
export function setupReport({O,pl},{node=process.versions.node,pack=io.packStatus(),env=process.env,now=Date.now(),platform=process.platform}={}){
  const items=[],add=(id,level,text,fix,provider)=>items.push({id,level,text,...(fix?{fix}:{}),...(provider?{provider}:{})});
  const again=say('해결한 뒤 다시 확인을 눌러 주세요.','Then press Check again.'),fixed=(ko,en)=>say(ko+' '+again.ko,en+' '+again.en);
  const reprobe=say('모델 다시 확인을 눌러 주세요.','Press Check models again.');
  if(parseInt(node)>=20)add('node','ok',say('Node '+node+' 사용 가능 (시험한 버전: Windows x64의 22.18.0, 24.21.0)','Node '+node+' works (tested on Windows x64: 22.18.0 and 24.21.0)'));
  else add('node','err',say('Node '+node+'에서는 실행할 수 없습니다. 20 이상이 필요합니다.','Node '+node+' is not supported. Version 20 or later is required.'),say('Node 24를 설치하고 마법사를 다시 열어 주세요.','Install Node 24 and open the wizard again.'));
  const P={accepted:['ok','검증된 배포본입니다.','This is a verified release.'],
    candidate:['warn','아직 승인되지 않은 후보 배포본입니다. 설정은 할 수 있지만 자동 배정은 실행되지 않습니다.','This pack is an unaccepted candidate. Setup works, but dispatch does not run.'],
    source:['warn','개발용 소스 폴더입니다. 설정은 할 수 있지만 자동 배정은 연결되지 않습니다.','This is a source checkout. Setup works, but dispatch stays unbound.'],
    damaged:['err','배포본 파일이 바뀌었거나 빠졌습니다. 이 폴더로 설치하지 마세요.','Release files were changed or are missing. Do not install from this folder.']}[pack];
  add('pack',P[0],say(P[1],P[2]),P[0]==='ok'?null:say('공식 릴리스를 새 폴더에 풀고 그 폴더의 마법사를 실행해 주세요.','Unpack the official release into a new folder and run its wizard.'));
  const ids=Object.keys(O.providers),age=now-Date.parse(O.probedAt);
  if(!ids.length)add('observations','err',say('확인된 AI 도구가 없습니다.','No AI tool was found.'),fixed('Claude, Codex, Antigravity 중 하나를 설치하고 로그인한 뒤 모델 다시 확인을 눌러 주세요.','Install and sign in to Claude, Codex or Antigravity, then press Check models again.'));
  else if(!(age<864e5))add('observations','warn',say('도구 확인 기록이 하루 이상 지났습니다.','The tool check is more than a day old.'),reprobe);
  else add('observations','ok',say('도구 확인 기록이 최신입니다.','The tool check is recent.'));
  const root=expandHome(pl.pin.canonicalRoot),names=installedSkillsOf(pl.pin),total=pl.pin.skills.length;
  let router=false;
  try{router=fs.readFileSync(path.join(root,'router','SKILL.md')).length>0;}catch{}
  const count=' ('+names.length+'/'+total+')',get=fixed('아래 외부 게임개발 스킬 팩에서 설치하거나 공식 출처의 안내대로 설치해 주세요.','Install it from the external skill pack panel below or from the official source.');
  if(!router)add('router','err',names.length?say('외부 스킬 팩이 일부만 설치되어 router 스킬을 읽을 수 없습니다'+count+'. 읽을 수 있을 때까지 모드 설치가 차단됩니다.','The external skill pack is incomplete and router cannot be read'+count+'. Mode install stays blocked until it can.')
    :say('외부 게임개발 스킬 팩이 없습니다. 모드를 설치하려면 최소한 router 스킬이 먼저 있어야 합니다.','The external gamedev skill pack is missing. At least its router skill must exist before the mode can be installed.'),get);
  else if(names.length<total)add('router','warn',say('router 스킬은 준비됐지만 스킬 팩 일부가 없습니다'+count+'.','router is ready, but part of the skill pack is missing'+count+'.'),get);
  else add('router','ok',say('외부 스킬 팩과 router 스킬이 준비되었습니다.','The external skill pack and its router skill are ready.'));
  for(const p of ids){
    const o=O.providers[p],id='provider-'+p,name=nm(p),bad=[['cli',o.cli.installed.state],['login',o.account.login.state]].find(([,s])=>s!=='observed');
    if(bad){
      const cli=bad[0]==='cli',miss=bad[1]==='missing';
      add(id,miss?'err':'warn',cli?miss?say(name+': 프로그램이 설치되어 있지 않습니다.',name+': the CLI is not installed.'):say(name+': 프로그램 설치 여부를 확인하지 못했습니다.',name+': the CLI could not be checked.')
        :miss?say(name+': 로그인이 필요합니다.',name+': sign-in is required.'):say(name+': 로그인 상태를 확인하지 못했습니다.',name+': the sign-in could not be checked.'),
        say((cli?'설치':'로그인')+'한 뒤 모델 다시 확인을 누르거나, 아래에서 이 회사를 꺼 주세요.',(cli?'Install it':'Sign in')+' and press Check models again, or turn this provider off below.'),p);
      continue;
    }
    // One company alone, so the answer does not depend on the other companies.
    const C={providers:{[p]:{agent:p}},tracks:{implementation:{owner:{provider:p}},planning:{},art:{}},artCorrection:null,toolDelegates:[]};
    const lack=Object.keys(presets).filter(k=>engine.selectPresetPools(C,O,pl.bl,k).providers[p].status!=='set');
    if(lack.length){
      const some=usable(C,O,pl.bl,p).length>0;
      add(id,some?'warn':'err',say(name+': '+lack.map(k=>presets[k]).join('·')+' 프리셋의 모델이 이 PC에 없습니다.',name+': this PC does not have the models of these presets: '+lack.map(k=>PRESET_EN[k]).join(', ')+'.'),
        some?say('자동으로 바꾸지 않습니다. 다음 단계로 가면 쓸 모델을 직접 고르거나 이 회사를 제외할 수 있습니다.','Nothing is replaced automatically. On the next step you can pick a model or exclude this provider.')
          :say('모델 다시 확인을 누르거나, 아래에서 이 회사를 꺼 주세요.','Press Check models again, or turn this provider off below.'),p);
    }else if(o.launchMode.evidence.state!=='observed')add(id,'warn',say(name+': Orca의 설치 목록에서 확인하지 못했습니다.',name+': not confirmed in the agent list of Orca.'),say('Orca에서 '+name+'를 사용할 수 있는지 확인한 뒤 모델 다시 확인을 눌러 주세요.','Check that Orca can use '+name+', then press Check models again.'),p);
    else add(id,'ok',say(name+': 로그인과 모델이 준비되었습니다.',name+': sign-in and models are ready.'),null,p);
  }
  // The same file rules as gm3 dispatch. A coordinator session has its own environment, so an unset variable is only a note.
  const set=env.ORCA_CLI_COMMAND,win=platform==='win32',file=p=>{try{return path.isAbsolute(p)&&!/^(\\\\|\/\/)/.test(p)&&fs.realpathSync.native(p)===p&&fs.statSync(p).isFile()&&(!win||/\.exe$/i.test(p));}catch{return false;}};
  const found=file(set||path.join(env.LOCALAPPDATA||'','Programs','orca','resources','bin','orca.exe'));
  if(found)add('orca','ok',say('Orca 실행 파일을 찾았습니다.','The Orca CLI was found.'));
  else if(set)add('orca','err',say('환경 변수 ORCA_CLI_COMMAND가 실제 Orca 실행 파일을 가리키지 않습니다.','ORCA_CLI_COMMAND does not point to the real Orca CLI file.'),say('orca.exe의 실제 절대 경로로 바꾸고 마법사를 다시 열어 주세요.','Set it to the real absolute path of orca.exe and open the wizard again.'));
  else add('orca','warn',say('기본 위치에서 Orca 실행 파일을 찾지 못했습니다. 설정은 할 수 있지만 자동 배정에는 필요합니다.','The Orca CLI is not in its default place. Setup works, but dispatch needs it.'),say('Orca를 설치하거나, 환경 변수 ORCA_CLI_COMMAND에 orca.exe의 실제 절대 경로를 넣고 마법사를 다시 열어 주세요.','Install Orca, or set ORCA_CLI_COMMAND to the real absolute path of orca.exe and open the wizard again.'));
  return {title:say('설치 전 준비 확인','Setup checks'),open:items.some(x=>x.level!=='ok'),items};
}
const officialNames=pin=>readLiveSkillCatalog(pin).liveSkillNames;
// converted: the loaded config recorded a Claude account (v3.7.3); the page shows the same notice as the approval summary
function evaluated(x,converted=false,liveSkills=officialNames(x.pin)){
  const draft=structuredClone(x.C),extra=x.scopeFindings.slice();
  if(converted)extra.push(convertedFinding(draft));
  if(Object.hasOwn(draft,'derived')){delete draft.derived;extra.push({code:'I07.derived-ignored',class:'INFO',message:'input derived block ignored'});}
  draft.install=null;
  const {early,findings,res}=engine.evaluateFull(draft,x.O,{bl:x.bl,pin:x.pin,extra,liveSkills});
  const eligible=Object.fromEntries(Object.keys(draft.providers).map(p=>[p,engine.elig(draft,x.O,x.bl,p)]));
  const evaluation={early,findings,eligible,secondary:early?[]:secondaryRows(draft),blocked:findings.some(f=>['BLOCK','ERROR'].includes(f.class)),w2:res?engine.w2Stats(draft,res):null};
  for(const k of ['cells','backupCells','delegateCells','clamps','suggestions','capBlocked'])evaluation[k]=res?.[k]??null;
  const choices=draftChoices(draft,x.O,x.bl,evaluation);
  if(choices.length)evaluation.choices=choices;
  const clash=artClash(draft,eligible);
  if(clash)evaluation.artClash=clash;
  const repair=poolRepair(draft,x.O,x.bl);
  if(repair)evaluation.repair=repair;
  return {draft,evaluation};
}
/** v3.7.7 (BL-6): compares a picked backup cell with the one the recommendation fills in when the cell has no override. own: it has one now. */
function autoBackup({C,O,bl},c){
  const at=x=>x.track===c.track&&x.role===c.role&&x.tier===c.tier,bare=structuredClone(C),all=bare.backupPolicy?.overrides??[],own=all.some(at);
  if(own)bare.backupPolicy.overrides=all.filter(x=>!at(x));
  const cell=engine.resolveCells(bare,O,bl).backupCells.find(at);
  return {own,same:!!cell&&cell.model===c.model&&cell.effort===c.effort};
}
function backup(base,x,b,converted){
  const actions=[],groups=['owner','reviewQa'],efforts=['low','medium','high','xhigh','max'];
  requireShape(keys(b,['draft','clearOverrides','maxEffortByRoleGroup','overrides','keepAuto','rule','pinAll','clearCap']));
  for(const k of ['clearOverrides','overrides'])if(k in b){
    requireShape(Array.isArray(b[k])&&b[k].length<=21&&b[k].length>0);
    for(const c of b[k])requireShape(keys(c,k==='overrides'?['track','role','tier','model','effort']:['track','role','tier'])&&['implementation','planning','art'].includes(c.track)&&['owner','stageReviewer','finalQa'].includes(c.role)&&['S','M','L'].includes(c.tier));
  }
  if(b.clearOverrides)actions.push({remove:b.clearOverrides});
  if('maxEffortByRoleGroup' in b){
    requireShape(keys(b.maxEffortByRoleGroup,groups));
    for(const g of groups)if(g in b.maxEffortByRoleGroup){
      const v=b.maxEffortByRoleGroup[g];requireShape(v===null||efforts.includes(v));
      actions.push(v===null?{clearCap:g}:{rule:g+' backup max = '+v});
    }
  }
  for(const c of b.overrides??[]){
    const provider=x.C.tracks[c.track]?.[c.role]?.backup;
    requireShape(typeof provider==='string'&&typeof c.model==='string'&&!/\s/.test(c.model)&&efforts.includes(c.effort));
    actions.push({rule:[provider,c.track,c.role,c.tier,'backup =',c.model,c.effort].join(' '),pinAll:true,cell:c});
  }
  if('keepAuto' in b)requireShape(typeof b.keepAuto==='boolean'&&'overrides' in b);
  if('pinAll' in b)requireShape(typeof b.pinAll==='boolean'&&'rule' in b);
  if('rule' in b){requireShape(typeof b.rule==='string');actions.push({rule:b.rule,pinAll:b.pinAll});}
  if('clearCap' in b){requireShape(groups.includes(b.clearCap));actions.push({clearCap:b.clearCap});}
  requireShape(actions.length);
  // One server-owned inventory per batch, including clear and final evaluation.
  const names=officialNames(x.pin);
  let draft=x.C,evaluation,findings=[];
  const steps=[];
  function rejected(r){
    const {primaryCount,unchangedPrimaryCount}=steps.at(-1);
    return {...r,bytes:undefined,data:{draft:null,evaluation:null,steps,failedStep:steps.length-1,primaryUnchanged:false,primaryCount,unchangedPrimaryCount}};
  }
  for(let a of actions){
    const ctx=context(base,{C:draft}),auto=a.cell&&autoBackup(ctx,a.cell);
    let r;
    // v3.7.7 (BL-6): picking what the cell already gets automatically pins nothing. keepAuto: the cell was automatic when the page opened it,
    // so going back to the automatic value drops the override made in between. An override that was there before stays one.
    if(auto?.same&&auto.own&&b.keepAuto){const {track,role,tier}=a.cell;a={remove:[{track,role,tier}]};}
    if(auto?.same&&!auto.own){
      const now=evaluated(ctx,converted,names).evaluation,n=now.cells?.length??0;
      r={status:'DRAFT',findings:now.findings,data:{kind:'keep-auto',rule:null,normalized:null,matched:1,written:0,skippedAlreadyDerived:1,skippedAlreadyOverride:0,conflicts:0,linkedMirrors:[],cells:[],config:draft,primaryCount:n,unchangedPrimaryCount:n}};
    }else if(a.remove){
      const before=evaluated(ctx,false,names).evaluation;
      draft=structuredClone(draft);
      for(const {track,role,tier} of a.remove){
        const arr=draft.backupPolicy?.overrides??[],i=arr.findIndex(c=>c.track===track&&c.role===role&&c.tier===tier);
        requireShape(i>=0);arr.splice(i,1);
      }
      const bp=engine.canonBackupPolicy(draft.backupPolicy);
      if(bp)draft.backupPolicy=bp;else delete draft.backupPolicy;
      evaluation=evaluated(context(base,{C:draft}),converted,names).evaluation;
      r={status:evaluation.blocked?'BLOCK':'DRAFT',exitCode:evaluation.blocked?2:0,findings:evaluation.findings,data:{kind:'clear-overrides',rule:null,normalized:null,matched:a.remove.length,written:a.remove.length,skippedAlreadyDerived:0,skippedAlreadyOverride:0,conflicts:0,linkedMirrors:[],cells:[],config:draft,removed:a.remove,primaryCount:before.cells?.length??0,unchangedPrimaryCount:before.cells&&evaluation.cells?engine.unchangedPrimaries(before,evaluation):0}};
    }else r=engine.applyBackupRule({...ctx,...a,liveSkills:names});
    const config=r.data?.config;
    const step={};
    for(const key of ['kind','rule','normalized','matched','written','skippedAlreadyDerived','skippedAlreadyOverride','conflicts','primaryCount','unchangedPrimaryCount','linkedMirrors','cells','removed']){
      if(r.data && key in r.data)step[key]=r.data[key];
    }
    steps.push(step);findings=r.findings;
    if(r.status!=='DRAFT')return rejected(r);
    draft=config;
  }
  evaluation=evaluated(context(base,{C:draft}),converted,names).evaluation;
  if(evaluation.blocked)return rejected({status:'BLOCK',exitCode:2,findings:evaluation.findings});
  const {primaryCount,unchangedPrimaryCount}=steps.at(-1);
  return ok('DRAFT',{draft,evaluation,steps,failedStep:null,inputs:x.inputsMeta,primaryCount,unchangedPrimaryCount,primaryUnchanged:steps.every(s=>s.primaryCount===s.unchangedPrimaryCount)},findings);
}
const expandHome=p=>typeof p==='string'&&(p.startsWith('~/')||p.startsWith('~\\'))?path.join(os.homedir(),p.slice(2)):p;
function installedSkillsOf(pin){
  const root=expandHome(pin?.canonicalRoot||'');
  return (pin?.skills||[]).filter(s=>fs.existsSync(path.join(root,s.name,'SKILL.md'))).map(s=>s.name);
}
// v3.7.2: scanRoots = the extra skill roots the page asked for last (scan-skills); undefined = the roots of the loaded config
function snapshot(opts,scanRoots){
  const base=io.readBase(opts);
  if(!base.pl)throw Object.assign(Error(),{result:failure(base)});
  const {pl}=base;
  let draft=null,findings=[],converted=false,pins;
  const modeId=opts.modeId??'',installed=modeId&&path.join(opts.orcaHome,modeId,'config.json');
  const configPath=opts.config??(installed&&fs.existsSync(installed)?installed:null);
  const meta=io.payloadMeta(pl);
  if(configPath){
    const x=io.loadInputs({configDraft:configPath,observations:opts.observations,payload:opts.payload});
    if(!x.schemas){const result=failure(x);if(opts.config)throw Object.assign(Error(),{result});findings=result.findings;}
    else{
      draft=x.C;converted=x.converted;pins=x.pins;
      const needPin=!opts.config&&draft.externalSkills&&draft.externalSkills.pinSha256!==meta.pinCanonicalSha256;
      const needVer=!opts.config&&draft.packVersion!==io.TOOL.version;
      if(needPin||needVer){
        draft=structuredClone(draft);
        if(needPin)draft.externalSkills.pinSha256=meta.pinCanonicalSha256;
        if(needVer)draft.packVersion=io.TOOL.version;
      }
    }
  }
  // v3.7.2: v3.7.1 accepted a repeated customTracks id (its wizard made one after a delete). The draft the page opens gets the later use renumbered,
  // so such a config can be upgraded; the page says which ids changed (data.renumberedTracks).
  let renumberedTracks=[];
  if(draft&&Array.isArray(draft.customTracks)&&new Set(draft.customTracks.map(t=>t&&t.id)).size!==draft.customTracks.length){draft=structuredClone(draft);renumberedTracks=renumberTrackIds(draft);}
  if(opts.config&&modeId&&draft.mode.id!==modeId)throw Object.assign(Error(),{result:failure({usage:'mode ID differs from config'})});
  const mode=draft?.mode??{id:modeId,displayName:'',triggers:[]};
  const {rows,finding}=io.readProjectSkills(opts.orcaHome,mode.id);
  if(finding)findings=[...findings,finding];
  const data=projection({draft,mode:{...mode,source:draft?(opts.config?'config':'installed'):'none'},upgrade:!!draft&&fs.existsSync(path.join(opts.orcaHome,mode.id,'config.json')),
    orcaHome:opts.orcaHome,renumberedTracks,converted,pins,scanRoots,rows},base);
  return {base,configPath,data,findings,converted,pins};
}
/** v3.8.1 the one source for the efforts the page offers: {provider: {model: [efforts]}}, asked from elig() itself with every model of this PC allowed (recommend.mjs obsOK):
 *  only what this PC has seen or the tool declares. A model that is missing, unconfirmed, without an effort or only another name has []; nobody makes up an effort for it. */
export const supportedEfforts=(O,bl)=>Object.fromEntries(Object.entries(O.providers).map(([p,o])=>{const can=engine.elig({providers:{[p]:{}}},O,bl,p);return [p,Object.fromEntries([...new Set([...(bl.ladders[p]??[]).map(r=>r.model),...o.models.map(m=>m.id)])].map(m=>[m,can.filter(x=>x.model===m).map(x=>x.effort)]))];}));
/** What the button of the page does about efforts that a known model does not have, said before it is pressed: {text, pools}, or null. Nothing else changes: cells that
 *  use such an effort are named. When no effort of a model is left, the next lower one it has takes the place, or its lowest. */
export function poolRepair(C,O,bl){
  const sup=supportedEfforts(O,bl),pools={},ko=[],en=[],lost=[];
  for(const [p,P] of Object.entries(C.providers)){
    const pool=(P.allowedPool??[]).map(r=>{
      const s=sup[p]?.[r.model]??[],keep=r.efforts.filter(e=>s.includes(e));
      if(!s.length||keep.length===r.efforts.length)return r; // a model that was not seen may only have been missed: its row is the user's to take out
      const bad=RANK.filter(e=>r.efforts.includes(e)&&!s.includes(e)),near=s.filter(e=>RANK.indexOf(e)<RANK.indexOf(bad[0])).pop()??s[0],who=nm(p)+' '+r.model+': '+bad.join(', ');
      for(const e of bad)lost.push([p,r.model,e].join());
      ko.push(who+(keep.length?' 빼기, '+keep.join('·')+' 유지':' 대신 '+near+' 켜기 (지원하는 강도가 남지 않음)'));
      en.push(who+(keep.length?' removed, '+keep.join(', ')+' kept':' replaced by '+near+' (no supported effort is left)'));
      return {...r,efforts:keep.length?keep:[near]};
    });
    if(pool.some((r,i)=>r!==P.allowedPool[i]))pools[p]=pool;
  }
  if(!lost.length)return null;
  const at=[],hit=(p,c,name)=>{if(c?.model&&lost.includes([p,c.model,c.effort].join()))at.push(name);};
  for(const [t,roles] of Object.entries(C.tracks??{}))for(const [role,r] of Object.entries(roles??{}))for(const [tier,c] of Object.entries(r?.cells??{}))hit(r.provider,c,[t,role,tier]);
  for(const o of C.backupPolicy?.overrides??[])hit(o.provider,o,[o.track,o.role,o.tier,'backup']);
  for(const [k,x] of [['artCorrection',C.artCorrection],['art3d',C.art3d],['audioProduction',C.audioProduction],...(C.customTracks??[]).map(t=>[t.id,t])])
    for(const c of [x&&{provider:x.provider,model:x.model,effort:x.effort},x?.reviewerCell,x?.backupCell,...Object.values(x?.cells??{}).map(c=>({provider:x.provider,...c}))])if(c)hit(c.provider,c,[k]);
  const list=f=>[...new Set(at.map(n=>n.map(f).join(' ')))].join(', ');
  ko.push(at.length?'이 강도를 쓰는 칸은 바꾸지 않으니 직접 다시 골라 주세요: '+list(nm):'배정 칸은 바뀌지 않습니다.');
  en.push(at.length?'Cells that use such an effort stay as they are. Pick a new effort for: '+list(String):'No assignment changes.');
  return {pools,text:say('모델이 지원하지 않는 추론 강도가 켜져 있습니다. 배정에는 쓰이지 않습니다. 정리하면 이렇게 됩니다.\n'+ko.join('\n'),'Some efforts that are on are not supported by their model. No assignment uses them. The cleanup does this.\n'+en.join('\n'))};
}
// v3.7.8: rows = the project-only folders of the opened mode (null: damaged); shownRows = the ones on the page, when it has changed them
function projection({draft,mode,upgrade,orcaHome,renumberedTracks,converted,pins,scanRoots,rows,shownRows=rows},base){
  const {pl}=base,meta=io.payloadMeta(pl);
  const LEGACY_CODEX=/^gpt-(6\.1-(sol|astra)|6-(sol|astra)|[0-5]\.)/,SKIP_CODEX=/^(gpt-reserve|codex-auto-review)$/;
  const catalogModels=Object.fromEntries(Object.keys(base.O.providers).map(p=>{
    const list=(pl.bl.ladders[p]||[]).map(r=>({model:r.model,efforts:r.efforts}));
    if(!list.length){
      for(const m of base.O.providers[p]?.models||[]){
        if(!m?.id||list.some(x=>x.model===m.id))continue;
        list.push({model:m.id,efforts:m.efforts?.length?m.efforts:['medium']});
      }
    }
    if(p==='codex'){
      const seen=new Set(list.map(x=>x.model)),extra=[];
      for(const m of base.O.providers[p]?.models||[]){
        if(!m?.id||seen.has(m.id)||LEGACY_CODEX.test(m.id)||SKIP_CODEX.test(m.id))continue;
        seen.add(m.id);extra.push({model:m.id,efforts:m.efforts||['low','medium','high','xhigh','max']});
      }
      extra.sort((a,b)=>(a.model.includes('luna')?-1:b.model.includes('luna')?1:a.model.localeCompare(b.model)));
      list.unshift(...extra);
    }
    return [p,list];
  }));
  const efforts=supportedEfforts(base.O,pl.bl);
  for(const [p,list] of Object.entries(catalogModels))for(const m of list)m.efforts=efforts[p][m.model]??[];
  const maxSupportedEffort=Object.fromEntries(Object.entries(efforts).map(([p,x])=>[p,Object.fromEntries(Object.entries(x).map(([m,l])=>[m,l.at(-1)??null]))]));
  // v3.7.7 (BL-4): the order of automatic picks on the page: the ladder with the placements of the config, then the other models by tier
  const pickOrders=Object.fromEntries(Object.entries(catalogModels).map(([p,list])=>{
    const ids=list.map(m=>m.model),ranked=(pl.bl.ladders[p]??[]).map(r=>r.model);
    if(!ranked.length)return [p,ids];
    for(const x of draft?.recommendationPolicy?.placements??[])if(x.provider===p&&!ranked.includes(x.model))ranked.splice(x.after?ranked.lastIndexOf(x.after.model)+1:0,0,x.model);
    return [p,pickOrder(p,ranked,p==='codex'?ids:ids.concat((base.O.providers[p]?.models??[]).map(m=>m.id)))];
  }));
  // a provider that is turned on starts with the first entry: the lowest ranked model, never the one that was found last
  const place=m=>{const i=pickOrders.codex.indexOf(m.model);return i<0?1e9:i;};
  catalogModels.codex?.sort((a,b)=>place(a)-place(b));
  // v3.7.5: display order only (step 2); a superset of what the page shows, which filters it
  const modelOrder=Object.fromEntries(Object.entries(catalogModels).map(([p,list])=>[p,displayOrder(p,[...list,...(draft?.providers?.[p]?.allowedPool??[])].map(m=>m.model).concat((base.O.providers[p]?.models??[]).map(m=>m.id)))]));
  // v3.7.3: the pins the loaded config recorded stay in this process; the scan uses them to leave out what would name the account
  const cat=withIntros(readLiveSkillCatalog(pl.pin,{orcaHome,extraRoots:scanRoots??draft?.externalSkills?.extraRoots,pins}),pl.pin,{orcaHome,pins});
  const liveSkillMeta={fromLock:cat.fromLock,liveCommit:cat.liveCommit,pinCommit:cat.pinCommit,addedSkills:cat.addedSkills,removedSkills:cat.removedSkills,isUpdated:cat.isUpdated};
  const data={draft,existingConfig:draft,renumberedTracks,mode,upgrade,
    observations:{...base.oMeta,providers:Object.keys(base.O.providers)},catalogModels,supportedEfforts:efforts,maxSupportedEffort,modelOrder,pickOrder:pickOrders,baseline:{version:meta.baselineVersion,sha256:meta.baselineSha256},payload:meta,
    pinSkills:cat.skills.map(s=>s.name),skillCatalog:cat.skills,skillGroups:cat.skillGroups,installedSkills:cat.installedSkills,customSkillCandidates:cat.customCandidates||[],systemSkillCandidates:cat.systemCandidates||[],skillRoots:cat.skillRoots||[],liveSkillMeta,skillPackSource:pl.pin.source||'gamedev-skills/awesome-gamedev-agent-skills',
    presets:Object.entries(presets).map(([id,nameKo])=>({id,nameKo})),evaluation:draft?evaluated(context(base,{C:draft}),converted).evaluation:null};
  return {...sf.unlisted(data,shownRows),projectSkills:rows};
}
export function projectRefresh(job,base){
  const data=projection({...job,draft:job.loaded,scanRoots:job.roots},base);
  const posted=job.posted?{...evaluated(context(base,{C:job.draft}),job.converted),projectSkills:job.shownRows}:null;
  return {data,posted};
}
export function workerEnv(source){
  if(process.platform!=='win32')return {...source};
  const names='SystemRoot WINDIR ComSpec SystemDrive PATH PATHEXT HOME USERPROFILE APPDATA LOCALAPPDATA TEMP TMP CLAUDE_CONFIG_DIR CODEX_HOME GEMINI_CLI_HOME ORCA_CLI_COMMAND ORCA_USER_DATA_PATH GMMP_CANDIDATE_MODE'.split(' ');
  const spellings=new Map(names.map(k=>[k.toUpperCase(),k]));
  return Object.fromEntries(Object.entries(source).map(([k,v])=>[spellings.get(k.toUpperCase())??k,v]));
}
export async function createWizardServer(opts){
  let snap=snapshot(opts);
  let ui;
  try {ui=io.readWizardUi();}catch(e){throw Object.assign(e,{result:domain(e.code,e.message)});}
  const token=crypto.randomBytes(24).toString('hex');
  const csp="default-src 'none'; script-src 'sha256-"+ui.scriptSha256B64+"'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  let sel;
  try{sel=io.selectStagingParent({...opts,configPath:snap.configPath,obsPath:opts.observations,payloadDir:snap.base.pl.dir});}
  catch(e){throw Object.assign(e,{result:domain(e.code,e.message)});}
  const residue=io.sweepStagingResidue(sel.parent);
  snap.findings.push(...residue);
  if(residue.length)(opts.stderr??(s=>process.stderr.write(s)))('I61.staging-residue-kept '+residue.length+'\n');
  const timeoutMs=opts.idleMs??opts.timeoutMs??600000;
  let shownRows=snap.data.projectSkills,found=null,finding=null;
  const findCtl=new AbortController();
  let staging,active,installBusy=false,closing=false,timer,port,resolveClosed,closeReason,scanRoots;
  // v3.7.2: system and personal skill candidates of the current scan roots, as the page shows them (read-only scan, skillsets.mjs)
  const skillScan=()=>{const pin=snap.base.pl.pin,cat=withIntros(readLiveSkillCatalog(pin,{orcaHome:opts.orcaHome,extraRoots:scanRoots??snap.data.draft?.externalSkills?.extraRoots,pins:snap.pins}),pin,{orcaHome:opts.orcaHome,pins:snap.pins});
    return {skillGroups:cat.skillGroups,customSkillCandidates:cat.customCandidates||[],systemSkillCandidates:cat.systemCandidates||[],skillRoots:cat.skillRoots||[]};};
  // v3.7 update check (PLAN-r6 1-2): on only when the CLI passes updateCheck:true (embedded tests may pass {transport,hasGit,timeoutMs}); read-only
  const updOn=opts.updateCheck===true||object(opts.updateCheck),updT=object(opts.updateCheck)?opts.updateCheck:{},updCtl=new AbortController();
  const hasGit=()=>typeof updT.hasGit==='function'?updT.hasGit()===true:typeof updT.hasGit==='boolean'?updT.hasGit:fs.existsSync(path.join(io.TOOL_ROOT,'.git'));
  const isPack=()=>typeof updT.isPack==='function'?updT.isPack()===true:typeof updT.isPack==='boolean'?updT.isPack:upd.isReleasePack(io.TOOL_ROOT,io.TOOL.version);
  const updMode=()=>hasGit()?'git':isPack()?'pack':null; // git checkout, standard (non-git) release folder, or neither (link only)
  let updLast=updOn?null:{state:'off'},updFlight=null;
  function updateCheck(){
    if(!updOn)return Promise.resolve(ok('UPDATE',updLast));
    updFlight??=upd.checkLatest({current:io.TOOL.version,transport:updT.transport,timeoutMs:updT.timeoutMs,signal:updCtl.signal})
      .then(r=>{const m=r.state==='available'||r.state==='major'?updMode():null;updLast={...r,git:m==='git',...(m==='pack'?{pack:true}:{})};return updLast;},()=>(updLast={state:'failed',reason:'network',git:false}))
      .finally(()=>{updFlight=null;});
    return updFlight.then(d=>ok('UPDATE',d));
  }
  let packAction;
  const pack=packService(opts,snap.base.pl.pin,{
    retire:()=>retire('superseded'),
    catalog:()=>{
      const c=readLiveSkillCatalog(snap.base.pl.pin);
      const data={pinSkills:c.skills.map(s=>s.name),skillCatalog:c.skills,installedSkills:c.installedSkills,
        liveSkillMeta:{fromLock:c.fromLock,liveCommit:c.liveCommit,pinCommit:c.pinCommit,addedSkills:c.addedSkills,removedSkills:c.removedSkills,isUpdated:c.isUpdated},...sf.unlisted(skillScan(),shownRows)};
      Object.assign(snap.data,data);
      return {...data,setup:setup()};
    }
  });
  const closed=new Promise(resolve=>{resolveClosed=resolve;});
  const previous=new Map();
  function detach(why){
    const entry=active;
    active=null;
    previous.set(entry.planHash,why);
    if(previous.size>64)previous.delete(previous.keys().next().value);
    return entry;
  }
  function retire(why){if(active)io.removeChild(staging,detach(why).seq);}
  let flight=null,revision=0,obsEntry=null,obsPath=opts.observations,draining=false;
  const kept={class:'INFO',code:'I61.staging-kept',message:'Some old temporary files remain.'};
  function cancel(f){
    if(!f||Atomics.exchange(f.stop,0,1))return;
    f.kill=setTimeout(()=>{if(f.worker)void f.worker.terminate();},15000);
    f.warn=setTimeout(()=>{process.exitCode=70;process.stderr.write('E64.refresh-drain\n');},20000);
  }
  function drain(){
    if(draining)return;
    draining=true;
    clearTimeout(timer);updCtl.abort();findCtl.abort();
    const f=flight;cancel(f);
    const sockets=new Promise(resolve=>{
      const force=setTimeout(()=>server.closeAllConnections(),2000);
      server.close(()=>{clearTimeout(force);resolve();});
      server.closeIdleConnections();
    });
    Promise.allSettled([sockets,f?.done,pack.close(),packAction,finding]).then(()=>{
      try{io.closeStaging(staging);}finally{resolveClosed(closeReason);}
    });
  }
  function close(reason='shutdown'){if(!closing){closeReason=reason;closing=true;drain();}return closed;}
  function touch(){clearTimeout(timer);if(timeoutMs)timer=setTimeout(()=>close('idle'),timeoutMs);}
  const setup=(view=snap)=>setupReport(view.base,opts.setupCheck);
  function state(view=snap,rev=revision,busy=!!flight){
    return ok('OK',{...view.data,texts:TEXTS,setup:setup(view),skillPack:pack.state(),refreshRevision:rev,refreshBusy:busy,version:io.TOOL.version,toolRoot:io.TOOL_ROOT.replace(/\\/g,'/'),update:{enabled:updOn,releasesUrl:upd.RELEASES_URL},session:{port,orcaHome:opts.orcaHome,timeoutMs,stagingParent:sel.parent}},view.findings);
  }
  function guard(f){
    if(closing||flight!==f||f.response.destroyed||Atomics.load(f.stop,0)||process.hrtime.bigint()>=f.deadline||
       f.snap!==snap||f.active!==active||f.path!==obsPath)throw Error();
  }
  function job(f,phase,data){
    guard(f);
    const workerData={...data,phase,stop:f.stop,deadline:f.deadline,production:true};
    const url=new URL('./refresh-worker.mjs',import.meta.url);
    const options={workerData,env:f.env,execArgv:[]};
    return new Promise((resolve,reject)=>{
      let result,failed=false;
      const worker=f.worker=opts.refreshWorker?opts.refreshWorker(url,options):new Worker(url,options);
      worker.on('message',m=>{
        if(m.receipt)f.receipts.push(m.receipt);
        if(m.result){
          if(result)failed=true;
          if(phase==='acl'&&m.receiptCount!==f.receipts.length){failed=true;f.unproved=true;}
          result=m.result;
        }
      });
      worker.on('messageerror',()=>{failed=true;cancel(f);});
      worker.on('error',()=>{failed=true;});
      worker.once('exit',code=>{
        f.worker=null;
        if(code||failed||!result)reject(Error());
        else resolve(result);
      });
    });
  }
  async function prepare(f,input){
    let step='probe',child,handle=staging;
    try{
      const result=await job(f,'probe',input);
      guard(f);
      if(result.failure){step=result.failure;throw Error();}
      const {observations:O,projected,notes}=result;
      let entry=obsEntry,base=snap.base;
      if(O){
        step='staging';
        if(!handle){
          const {parent,limit,orcaHome,obsPath,payloadDir,configPath,aclFault}=sel;
          const opened=await job(f,'acl',{selection:{parent,limit,orcaHome,obsPath,payloadDir,configPath,aclFault}});
          guard(f);
          handle=opened.handle;
          if(!handle||handle.parent!==sel.parent||path.resolve(handle.root,'..')!==path.resolve(sel.parent)||
             !io.rootIntact(handle)||!f.receipts.every(r=>io.receiptIntact(r)))throw Error();
        }
        if(!io.rootIntact(handle))throw Error();
        child=io.makeChild(handle);
        entry=io.stageObservations(handle,child,observationBytes(O));
        base={pl:base.pl,O,oMeta:{path:entry.file,bytes:entry.bytes,sha256:entry.sha256}};
      }
      step='evaluation';
      if(io.loadPayload(base.pl.dir).treeSha!==input.treeSha)throw Error();
      const data={...projected.data,observations:{...base.oMeta,providers:Object.keys(base.O.providers)}};
      const next={...snap,base,data,pins:input.pins,converted:input.converted,findings:notes};
      const reply=state(next,revision+1,false);
      if(projected.posted)Object.assign(reply.data,projected.posted);
      JSON.stringify(reply);
      if(entry&&!io.observationsIntact(handle,entry))throw Error();
      guard(f);
      // Commit point. No async boundary before detaching the previous approval.
      const oldPlan=active,oldObs=obsEntry;
      if(active)detach('superseded');
      snap=next;staging=handle;obsEntry=entry;obsPath=base.oMeta.path;scanRoots=input.roots;shownRows=input.shownRows;revision++;
      for(const retired of [oldPlan,oldObs!==entry?oldObs:null]){
        if(!retired)continue;
        try{if(!io.removeChild(staging,retired.seq))notes.push(kept);}catch{notes.push(kept);}
      }
      return reply;
    }catch{
      if(step==='staging')delete sel.aclFault;
      const error=domain('E64.refresh-failed',step);
      if(child&&!io.removeChild(handle,child.seq))error.findings.push(kept);
      if(!io.unwind(f.receipts)||f.unproved)error.findings.push(kept);
      return error;
    }
  }
  function refresh(b,response){
    if(installBusy)refuse(409,'E61.install-busy');
    requireShape(keys(b,['draft','projectSkills'])&&(!('draft' in b)||object(b.draft)));
    const pageRows='projectSkills'in b?rowsOf(b):shownRows;
    const raw=b.draft??snap.data.draft;
    let x;
    try{x=raw?context(snap.base,{C:raw}):null;}catch{return domain('E64.refresh-failed','draft');}
    if(x?.error)return failure({usage:'invalid draft',code:x.error.findings[0].code});
    if(x?.scopeFindings.length)return domain('E64.refresh-failed','scope');
    const draft=x?.C??null;
    const pins=mergePins(...[snap.pins,x?.pins].filter(Boolean));
    const roots=b.draft?(draft.externalSkills?.extraRoots??[]):scanRoots??draft?.externalSkills?.extraRoots;
    const input={draft,pins,roots,converted:!!(snap.converted||x?.converted),posted:!!b.draft,
      loaded:snap.data.draft,mode:snap.data.mode,upgrade:snap.data.upgrade,renumberedTracks:snap.data.renumberedTracks,
      rows:snap.data.projectSkills,shownRows:pageRows,orcaHome:opts.orcaHome,current:snap.base.O,payload:snap.base.pl.dir,treeSha:snap.base.pl.treeSha};
    const ms=opts.refreshDeadlineMs??210000;
    pack.invalidate();
    const f=flight={response,snap,active,path:obsPath,env:workerEnv(process.env),stop:new Int32Array(new SharedArrayBuffer(4)),
      deadline:process.hrtime.bigint()+BigInt(ms)*1000000n,receipts:[]};
    const aborted=()=>cancel(f),timer=setTimeout(aborted,ms);
    response.once('close',aborted);
    f.done=prepare(f,input).finally(()=>{
      response.off('close',aborted);
      clearTimeout(timer);clearTimeout(f.kill);clearTimeout(f.warn);
      if(flight===f)flight=null;
    });
    return f.done;
  }
  /** One question to Orca for its worktrees: {orcaBin, takenAt, answer, error}. off: no Orca is running here, so there is nobody to ask. */
  function askOrca(){
    const orcaBin=(()=>{
      if(process.platform==='win32'){
        const p=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'Programs','orca','resources','bin','orca.exe');
        if(driveAbs(p)&&fs.existsSync(p))return p;
      }
      return 'orca';
    })();
    const takenAt=new Date(),ps=cliSpawn(orcaBin,['worktree','ps','--json'],{encoding:'utf8',shell:false,timeout:10000,maxBuffer:16777216,windowsHide:true});
    let answer;
    try{answer=JSON.parse(ps.stdout);}catch{}
    if(ps.error||ps.status!==0)return {orcaBin,takenAt,off:ps.error?['ENOENT','EWRAPPER'].includes(ps.error.code):!object(answer)||answer.error?.code==='runtime_unavailable',error:ps.error?.message||(ps.stderr||'orca worktree ps failed').trim()};
    return object(answer)?{orcaBin,takenAt,answer,error:''}:{orcaBin,takenAt,error:'invalid worktree ps json'};
  }
  // v3.8.1: gm3 stops working on a card whose pack was replaced, so nothing is planned or installed for an installed gm3 while a card is open, also when the
  // wizard was opened for another mode. The rule is the one of the plugin (update.ts noOpenCards): every worker in the list counts, and a list that is not whole
  // counts as "maybe". Without a running Orca no card can go on, so an offline install is not stopped.
  function cardStop(modeId){
    if(modeId!==DISPATCH_MODE||opts.sessionReader||!fs.existsSync(path.join(opts.orcaHome,modeId)))return '';
    const {off,error,answer,takenAt}=askOrca();
    if(off)return '';
    const list=error?{complete:false}:rt.readSnapshot(answer,{takenAt});
    return !list.complete?'E61.cards-unknown':list.sessions.some(s=>s.worker)?'E61.cards-active':'';
  }
  // sessions: the targets of the notice; rows: every open session, null when Orca gave no whole list
  function discoverModeSessions(modeId){
    if(opts.sessionReader){const r=opts.sessionReader(modeId);return {rows:r.error?null:r.sessions.map(t=>({on:true,session:null,addr:t.addr,row:sessionRow({key:t.addr,name:t.name,agentType:t.agent,worktreeLabel:t.wt,state:'on'})})),...r};}
    const {orcaBin,takenAt,answer,error}=askOrca();
    if(error)return {orcaBin,sessions:[],error};
    const selfId=ownAddress(opts.senderEnv??process.env,opts.from);
    const at={answer,takenAt,orcaHome:opts.orcaHome,modeId,selfId};
    let open={rows:null};
    try{open=openRows(at);}catch{} // the list is an extra: the notice goes on without it
    return {orcaBin,sessions:modeTargets(at),error:'',...open};
  }
  const MODE=/^[a-z0-9][a-z0-9_-]{0,31}$/i;
  const keyList=v=>Array.isArray(v)&&v.length<=100&&v.every(k=>typeof k==='string'&&/^[0-9A-Za-z][0-9A-Za-z._:-]{0,255}$/.test(k));
  // what the page was shown last: a ticked session counts only while its AI, pane and workspace are still the ones of the list
  let shownSessions=new Map();
  const facts=({session:s})=>JSON.stringify([s?.agentType,s?.paneKey,s?.worktreeId]);
  function scanSessions(modeId){
    let look={sessions:[],rows:null};
    try{look=discoverModeSessions(modeId);}catch{} // after an install nothing Orca answers may turn into an error
    shownSessions=new Map((look.rows??[]).map(r=>[r.row.key,facts(r)]));
    return {sessions:look.sessions,scan:scanOf(look.rows)};
  }
  const liveRow=(look,key)=>{const r=(look.rows??[]).find(x=>x.row.key===key);return !r?{code:'not_open'}:shownSessions.get(key)!==facts(r)?{code:'session_changed'}:{r};};
  const refusal=(look,key,here)=>{const {r,code}=liveRow(look,key);return code??(r.on?'':r.row.reason?'not_registrable':here?'':'mode_missing');};
  /** Writes the ticked sessions into the registry as if each had registered itself, a form every v3.8.x reads. look is an answer of Orca from this very request. */
  function registerOpen(modeId,wanted,look){
    const mid=modeId.toLowerCase(),here=rt.listInstalledModes(opts.orcaHome)?.some(m=>m.modeId===mid),registered=[],registerFailed=[];
    for(const key of wanted){
      const r=(look.rows??[]).find(x=>x.row.key===key);let code=refusal(look,key,here);
      if(!code&&!r.on)try{const w=rt.registerSession({orcaHome:opts.orcaHome,session:r.session,modeId:mid,source:'skill',state:'active',snapshot:look.list,now:new Date()});code=w.ok?'':w.code;}catch{code='write_failed';}
      if(code)registerFailed.push({key,name:r?.row.name??key,error:code});else registered.push(sessionRow({...r.row,state:'on',otherModeId:null}));
    }
    return {registered,registerFailed};
  }
  // v3.7.8 step 5: every change of a skill folder is one request. The draft and the rows live on the page, and a refusal carries neither, so nothing there
  // can be half changed. A change that was made retires the plan sealed before it, so its approval no longer installs anything.
  function rowsOf(b){
    requireShape(b.projectSkills===null||Array.isArray(b.projectSkills)&&!sf.rowErrors(b.projectSkills).length);
    return b.projectSkills;
  }
  function folderShape(b){
    requireShape(keys(b,['draft','projectSkills','action'])&&object(b.draft)&&'projectSkills'in b&&sf.actionOk(b.action));
    rowsOf(b);
  }
  const refused=why=>({status:'BLOCK',exitCode:2,findings:[{code:'E65.'+why,class:'BLOCK',message:sf.REFUSED[why][1]}],data:null});
  function skillFolders(b){
    folderShape(b);
    const x=context(snap.base,{C:b.draft});
    if(x.error)return {...x.error,data:null};
    const ctx={pin:x.pin,official:[...officialNames(x.pin),...x.pin.skills.map(s=>s.name)],orcaHome:opts.orcaHome,pins:mergePins(...[snap.pins,x.pins].filter(Boolean)),found,projects:found?.projects};
    const r=sf.changeFolders({config:x.C,roots:b.projectSkills},b.action,ctx);
    if(r.error)return refused(r.error);
    const view=sf.folderView(r,ctx);
    if(r.changed)retire('superseded');
    scanRoots=r.config.externalSkills?.extraRoots;shownRows=r.roots;
    return ok('FOLDERS',{changed:r.changed,draft:r.config,projectSkills:r.roots,...view,...sf.unlisted(skillScan(),r.roots)});
  }
  // one question to Orca at a time; a failed one keeps the folders that were found before
  function findFolders(){
    return finding??=sf.findFolders({run:opts.repoRunner,signal:findCtl.signal})
      .then(r=>{found=r.state==='ok'||!found?r:{...found,state:r.state};}).finally(()=>{finding=null;});
  }
  // undefined: plan.mjs goes on with the installed document. That is also right for an empty list when the page never saw the rows of this mode
  function planRows(b,modeId){
    if(!b.projectSkills||modeId===snap.data.mode.id)return b.projectSkills??undefined;
    const own=io.readProjectSkills(opts.orcaHome,modeId);
    if(!own.finding&&!own.rows.length)return b.projectSkills;
    return b.projectSkills.length?null:undefined;
  }
  function dispatch(name,b){
    if(name==='state')return state();
    if(name==='ping'){requireShape(keys(b,[]));return ok('PONG',{timeoutMs});}
    if(name==='setup-check'){requireShape(keys(b,[]));return ok('SETUP',setup());}
    if(name==='scan-skills'){
      requireShape(keys(b,['extraRoots'])&&Array.isArray(b.extraRoots)&&b.extraRoots.length<=4&&new Set(b.extraRoots).size===b.extraRoots.length
        &&b.extraRoots.every(r=>typeof r==='string'&&r.length>=2&&r.length<=260&&/^(~\/|[A-Za-z]:\/|\/)./.test(r)));
      scanRoots=b.extraRoots.slice();
      const data=sf.unlisted(skillScan(),shownRows);Object.assign(snap.data,data);
      return ok('SCANNED',data);
    }
    if(name==='skill-folders')return skillFolders(b);
    if(name==='open-sessions'){
      requireShape(keys(b,['modeId'])&&typeof b.modeId==='string'&&MODE.test(b.modeId));
      return ok('OPEN_SESSIONS',scanSessions(b.modeId).scan);
    }
    if(name==='notify-sessions'){
      requireShape(keys(b,['modeId','txId','dryRun','registerKeys','notifyKeys'])&&typeof b.modeId==='string'&&MODE.test(b.modeId)&&(!('txId'in b)||typeof b.txId==='string')&&(!('dryRun'in b)||typeof b.dryRun==='boolean')
        &&['registerKeys','notifyKeys'].every(k=>!(k in b)||keyList(b[k])));
      // v3.8.1: with keys only the ticked sessions count, looked up again in a new answer of Orca; without keys everything is as in v3.8.0
      const picked='registerKeys'in b||'notifyKeys'in b,look=discoverModeSessions(b.modeId),{orcaBin,rows}=look,none=picked?{registered:[],registerFailed:[],skipped:[]}:{};
      if(look.error||picked&&!rows)return ok('NOTIFIED',{...none,sessions:[],sent:[],failed:[{addr:'orca',error:'orca_unavailable'}],dryRun:!!b.dryRun,copy:null,note:{
        ko:'Orca에서 열린 세션 목록을 가져오지 못했습니다. Orca가 켜져 있는지 확인한 뒤 다시 눌러 주세요. 설치는 정상적으로 끝났습니다.',
        en:'Could not read the open sessions from Orca. Check that Orca is running and try again. The installation is complete.'}});
      let targets=look.sessions,done={};
      const lead=[];
      if(picked){
        const reg=[...new Set(b.registerKeys??[])],pick=[...new Set(b.notifyKeys??[])],may=(l,extra)=>pick.map(key=>({key,...liveRow(l,key)})).filter(x=>x.r?.row.canNotify&&(x.r.on||extra(x)));
        const asTarget=({key,r})=>({key,addr:r.addr,name:r.row.name,agent:r.row.agentType??'',wt:r.row.worktreeLabel});
        if(b.dryRun){
          const here=rt.listInstalledModes(opts.orcaHome)?.some(m=>m.modeId===b.modeId.toLowerCase()),wouldRegister=reg.filter(k=>!refusal(look,k,here));
          targets=may(look,x=>wouldRegister.includes(x.key)).map(asTarget);
          done={wouldRegister,wouldNotify:targets.map(t=>t.key),registerFailed:reg.filter(k=>!wouldRegister.includes(k)).map(key=>({key,error:refusal(look,key,here)})),skipped:pick.filter(k=>!targets.some(t=>t.key===k))};
        }else{
          done=registerOpen(b.modeId,reg,look);
          // after a change Orca is asked again: a notice goes only to a session that the registry now proves to have the mode
          targets=(pick.length?may(done.registered.length?discoverModeSessions(b.modeId):look,()=>false):[]).map(asTarget);
          done.skipped=pick.filter(k=>!targets.some(t=>t.key===k)&&!done.registerFailed.some(x=>x.key===k));
        }
      }
      if(b.dryRun)return ok('NOTIFIED',{...none,...done,sessions:targets,sent:[],failed:[],dryRun:true});
      const modeDir=path.join(opts.orcaHome,b.modeId).replace(/\\/g,'/');
      const bkDir=b.txId?path.join(opts.orcaHome,'.backups',b.modeId,b.txId,b.modeId).replace(/\\/g,'/'):'';
      const subject=b.modeId+' mode updated to GMMP v'+io.TOOL.version,from=noticeSender(opts.senderEnv??process.env,opts.from);
      const body=[
        b.modeId+' mode configuration and PLAYBOOK were updated to GMMP v'+io.TOOL.version+'.',
        'Re-read '+b.modeId+' config.json and PLAYBOOK.md on your next '+b.modeId+' action.',
        'Canonical files: '+modeDir+'/PLAYBOOK.md, '+modeDir+'/config.json',
        ...(bkDir?['Prior backup: '+bkDir]:[]),
        'Do not interrupt in-flight work. This notice is informational only and grants no approval for new implementation, restart, reassignment, or testing.'
      ].join('\n');
      const sent=[],failed=[];
      let external=!from;
      const send=opts.noticeRunner??((...a)=>cliSpawn(orcaBin,['orchestration','send',...a],{encoding:'utf8',shell:false,timeout:12000,windowsHide:true}));
      for(const t of targets){
        if(external){failed.push({...t,error:'no_sender'});continue;}
        const own=done.registered?.some(x=>x.key===t.key)?body+'\nThe user registered this session for '+b.modeId+' in the setup wizard.':body;
        const r=send('--to',t.addr,`--from`,from,'--type','status','--subject',subject,'--body',own,'--json');
        let midOut='';
        try{midOut=JSON.parse(r.stdout).result?.messageId||'';}catch{}
        if(!r.error&&r.status===0)sent.push({...t,messageId:midOut});
        else{const error=sendCode(r);external=NO_SENDER.test(error);failed.push({...t,error});}
      }
      if(picked){
        lead.push(say('등록 '+done.registered.length+'곳 · 알림 발송 '+sent.length+'곳.','Registered '+done.registered.length+' · notified '+sent.length+'.'));
        if(done.registerFailed.length){const who=done.registerFailed.map(x=>x.name+' ('+x.error+')').join(', ');lead.push(say(done.registerFailed.length+'곳은 등록하지 못했습니다: '+who+'. 다시 스캔한 뒤 시도해 주세요.','Could not register '+done.registerFailed.length+' session(s): '+who+'. Scan again and retry.'));}
        if(done.skipped.length)lead.push(say(done.skipped.length+'곳은 지금 알림을 받을 수 없어 건너뛰었습니다.','Skipped '+done.skipped.length+' session(s) that cannot get a notice now.'));
      }
      return ok('NOTIFIED',{sessions:targets,...done,sent,failed,dryRun:false,...noticeText({modeId:b.modeId,sent,failed,external:external&&failed.length>0,subject,body,lead})});
    }
    if(name==='install'){
      if(installBusy)refuse(409,'E61.install-busy');
      requireShape(keys(b,['planHash','approve','shown'])&&typeof b.planHash==='string'&&/^[a-f0-9]{64}$/.test(b.planHash)&&typeof b.approve==='string');
      if(previous.has(b.planHash))refuse(409,'E61.plan-'+previous.get(b.planHash));
      if(active?.planHash!==b.planHash)refuse(404,'E61.plan-unknown');
      if(active.status!=='READY')refuse(409,'E61.plan-not-ready');
      if(!/^APPROVE-[a-f0-9]{12}$/.test(b.approve)||!equal(b.approve,active.challenge))refuse(403,'E61.approve');
      const sh=active.shown;
      if(sh?!(keys(b.shown,['summarySha256','detailSha256'])&&b.shown.summarySha256===sh.summarySha256&&b.shown.detailSha256===sh.detailSha256):'shown' in b)refuse(409,'E61.display-mismatch');
      const stop=cardStop(active.modeId);
      if(stop)refuse(409,stop); // the plan stays, so the same approval works once the card is closed
      if(!io.stagingIntact(staging,active)||(obsEntry&&!io.observationsIntact(staging,obsEntry))){retire('consumed');refuse(409,'E61.plan-tampered');}
      const entry=detach('consumed');
      installBusy=true;
      try{
        const result=io.executePlanBytes(entry.planBytes,b.approve,{faultAt:opts.faultAt});
        if(result.status==='APPLIED'){
          const {txId,installId,operations}=result.data;
          const rollbackCommand='node "'+path.join(io.TOOL_ROOT,'tools','cli.mjs')+'" rollback --orca-home "'+opts.orcaHome+'" --mode-id '+entry.modeId+' --tx '+txId;
          const modeDir=path.join(opts.orcaHome,entry.modeId).replace(/\\/g,'/');
          const backupDir=path.join(opts.orcaHome,'.backups',entry.modeId,txId,entry.modeId).replace(/\\/g,'/');
          const {sessions:openSessions,scan:openSessionScan}=scanSessions(entry.modeId);
          result.data={txId,installId,operations,rollbackCommand,modeDir,backupDir,openSessions,openSessionScan};
        }
        return result;
      }finally{try{io.removeChild(staging,entry.seq);}finally{installBusy=false;}}
    }
    // manual {company: model} is the user's own pick. With a preset it feeds that preset; alone it repairs the posted draft (pickModels).
    if(name==='preset')requireShape(keys(b,['draft','q1','preset','resetManual','manual'])&&('preset'in b?Object.hasOwn(presets,b.preset):object(b.draft)&&object(b.manual)&&!('resetManual'in b))&&(Object.hasOwn(b,'q1')!==Object.hasOwn(b,'draft'))&&(object(b.q1)||object(b.draft))&&(!('resetManual'in b)||typeof b.resetManual==='boolean')
      &&(!('manual'in b)||object(b.manual)&&Object.keys(b.manual).length>0&&Object.values(b.manual).every(m=>typeof m==='string'&&/^\S{1,64}$/.test(m))));
    else requireShape(object(b.draft)&&(name==='backup-rule'||keys(b,name==='plan'?['draft','projectSkills']:['draft'])));
    if(name==='plan'&&'projectSkills'in b)rowsOf(b);
    const x=context(snap.base,b.q1?{q1:b.q1}:{C:b.draft});
    if(x.error)return {...x.error,data:name==='plan'?null:{draft:null,evaluation:null}};
    const converted=snap.converted||x.converted;
    if(name==='recommend'){const data=evaluated(x,converted);return ok('EVALUATED',data,data.evaluation.findings);}
    if(name==='preset'){
      requireShape(Object.keys(b.manual??{}).every(p=>Object.hasOwn(x.C.providers,p)));
      if(!('preset'in b)){
        const {draft,error,code='B2.pool-empty'}=pickModels(x.C,x.O,x.bl,b.manual);
        if(error)return {status:'BLOCK',exitCode:2,findings:[{code,class:'BLOCK',message:error}],data:{draft:null,evaluation:null}};
        const next=context(snap.base,{C:draft});
        if(next.error)return {...next.error,data:{draft:null,evaluation:null}};
        const data=evaluated(next,converted);
        return ok('DRAFT',data,data.evaluation.findings);
      }
      const r=engine.applyPreset({...x,preset:b.preset,resetManual:b.resetManual,manualModels:b.manual});
      if(!r.data)return {...r,data:{draft:null,evaluation:null}};
      const {config:draft,configSha256,...data}=r.data,choices=presetChoices(x.C,x.O,x.bl,b.preset,data.providers);
      if(choices.length)data.choices=choices;
      return {...r,bytes:undefined,data:{...data,draft,written:false,evaluation:draft?evaluated(context(snap.base,{C:draft}),converted).evaluation:null}};
    }
    if(name==='backup-rule')return backup(snap.base,x,b,converted);
    const projectSkills=planRows(b,x.C.mode.id);
    if(projectSkills===null)return refused('other-mode');
    const stop=cardStop(x.C.mode.id);
    if(stop)return {status:'BLOCK',exitCode:2,findings:[{code:stop,class:'BLOCK',message:EN_ONLY.get(stop)}],data:null};
    try{
      if(obsEntry&&!io.observationsIntact(staging,obsEntry))refuse(409,'E61.plan-tampered');
      staging??=io.openStaging(sel);
      const pins=snap.pins?mergePins(snap.pins,x.pins):x.pins;
      const {result,entry}=io.planFromDraft({C:x.C,converted,pins,obsPath,orcaHome:opts.orcaHome,payloadDir:snap.base.pl.dir,staging,projectSkills});
      if(!entry)return {...result,data:null};
      retire('superseded');active=entry;
      const {planHash,planSha256,operations,modeId,challenge}=entry;
      const {installId,kind,summaryMarkdown}=result.data;
      return {...result,status:entry.status,data:{planHash,planSha256,operations,modeId,approval:challenge?{challenge}:null,installId,kind,summaryMarkdown,...(entry.detail?{detail:{planHash,chars:entry.detail.chars,sha256:entry.detail.sha256,markdown:entry.detail.text}}:{})}};
    }catch(e){if(e.httpCode)throw e;if(e.code==='E61.staging-acl')delete sel.aclFault;
      return domain(e.code?.startsWith('E61.')?e.code:'E42.io-error',e.message);}
  }
  const server=http.createServer({requireHostHeader:false,headersTimeout:10000,requestTimeout:30000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    function send(status,body,type='application/json; charset=utf-8'){
      const bytes=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body,(key,value)=>{
        if(key==='findings'&&Array.isArray(value))return value.map(localized);
        if(['message','ko','en'].includes(key)&&typeof value==='string')return redact(value,token);
        return value;
      }));
      res.writeHead(status,{'Content-Type':type,'Content-Length':bytes.length});res.end(bytes);
    }
    try{
      const target=req.url,h=req.headers,method=req.method;
      if(closing)refuse(503,'E60.closing');
      if(!target.startsWith('/')||target.startsWith('//')||Buffer.byteLength(target)>2048||/[?#]/.test(target))refuse(400,'E60.target');
      const host=h.host?.toLowerCase();
      if(req.headersDistinct.host?.length!==1||!['localhost:'+port,'127.0.0.1:'+port].includes(host))refuse(403,'E60.host');
      if(method==='OPTIONS')refuse(405,'E60.method','GET, POST');
      const getBody=()=>{if(h['transfer-encoding']||Number(h['content-length']??0)!==0)refuse(400,'E60.get-body');};
      if(!target.startsWith('/api/')){
        if(!['/','/favicon.ico'].includes(target))refuse(404,'E60.not-found');
        if(method!=='GET')refuse(405,'E60.method','GET');getBody();
        res.setHeader('Content-Security-Policy',csp);return send(target==='/'?200:204,target==='/'?ui.bytes:Buffer.alloc(0),'text/html; charset=utf-8');
      }
      if('origin'in h&&!['http://localhost:'+port,'http://127.0.0.1:'+port].includes(h.origin.toLowerCase()))refuse(403,'E60.origin');
      if('sec-fetch-site'in h&&!['same-origin','none'].includes(h['sec-fetch-site']))refuse(403,'E60.fetch-site');
      const got=h['x-gmmp-token'];if(!got)refuse(401,'E60.token-missing');
      if(!/^[a-f0-9]{48}$/.test(got)||!equal(got,token))refuse(403,'E60.token');
      touch();
      const name=target.slice(5);
      if(!['state','ping','setup-check','probe','preset','recommend','backup-rule','plan','install','install-skill-pack','scan-skills','skill-folders','open-sessions','notify-sessions','update-check','update-request','skill-pack-check','skill-pack-inspect','shutdown'].includes(name))refuse(404,'E60.not-found');
      const allowed=name==='state'?'GET':'POST';
      if(method!==allowed)refuse(405,'E60.method',allowed);
      let b;
      if(method==='GET')getBody();
      else{
        if(h['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json')refuse(415,'E60.content-type');
        if(Number(h['content-length'])>524288)refuse(413,'E60.body-too-large');
        const chunks=[];let size=0;
        for await(const chunk of req.iterator({destroyOnReturn:false})){size+=chunk.length;if(size>524288)refuse(413,'E60.body-too-large');chunks.push(chunk);}
        if(closing)refuse(503,'E60.closing');
        try{b=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{refuse(400,'E60.body-json');}
        if(!object(b))refuse(400,'E60.body-json');
      }
      if(name==='state'&&!installBusy){
        await pack.initial();
        if(closing||res.destroyed)return;
      }
      if(flight&&['probe','plan','install','scan-skills','skill-folders','install-skill-pack','update-request','open-sessions','notify-sessions'].includes(name))refuse(409,'E61.refresh-busy');
      if(!['state','ping','shutdown','update-check'].includes(name)&&(installBusy||pack.fenced))refuse(409,'E61.install-busy');
      if(name==='skill-pack-check'||name==='skill-pack-inspect'){
        if(flight)refuse(409,'E61.refresh-busy');
        requireShape(keys(b,[]));
        const data=await pack.round(name==='skill-pack-check'?'check':'inspect',res);
        if(!res.destroyed&&!closing)send(200,ok('PACK',data));
        return;
      }
      if(name==='install-skill-pack'){
        requireShape(keys(b,['ticket','confirm']));
        installBusy=true;
        try{
          packAction=pack.action(b,res);
          const data=await packAction;
          if(closing||res.destroyed)return;
          if(!data){
            res.setHeader('Connection','close');
            return send(409,{status:'REFUSED',findings:[{class:'ERROR',code:'E62.skill-pack-stale',message:'E62.skill-pack-stale'}],data:pack.wait()});
          }
          return send(200,ok(data.state==='current'?'INSTALLED':'UNVERIFIED',data));
        }finally{installBusy=false;packAction=null;}
      }
      if(name==='probe'){
        const result=await refresh(b,res);
        if(!res.destroyed)send(200,result);
        return;
      }
      if(name==='update-check'){requireShape(keys(b,[]));return send(200,await updateCheck());}
      if(name==='update-request'){
        requireShape(keys(b,['version','mode'])&&typeof b.version==='string'&&(!('mode'in b)||b.mode==='pack'));
        if(installBusy)refuse(409,'E61.install-busy');
        if((updLast?.state!=='available'&&updLast?.state!=='major')||updLast.latest!==b.version||!/^\d{1,16}\.\d{1,16}\.\d{1,16}$/.test(b.version))refuse(409,'E63.update-stale');
        const mode=b.mode??'git';if(!updLast[mode]||updMode()!==mode)refuse(409,'E63.update-no-'+mode); // re-checked at request time: the folder may have changed since the check
        closeReason='update-requested '+b.version;closing=true;drain();res.setHeader('Connection','close');return send(200,{status:'CLOSING'});
      }
      if(name==='shutdown'){requireShape(keys(b,[]));closeReason='shutdown';closing=true;drain();res.setHeader('Connection','close');return send(200,{status:'CLOSING'});}
      if(name==='skill-folders'&&b.action?.type==='find'){
        folderShape(b);
        await findFolders();
        if(closing||res.destroyed)return;
      }
      send(200,dispatch(name,b));
    }catch(e){
      if(e.result)return send(200,e.result);
      res.setHeader('Connection','close');
      if(e.allow)res.setHeader('Allow',e.allow);
      const code=e.httpCode?e.code:'E99.internal';
      send(e.httpCode??500,{status:'REFUSED',findings:[{class:'ERROR',code,message:code}]});
    }
  });
  server.maxHeadersCount=64;server.keepAliveTimeout=5000;
  await new Promise((resolve,reject)=>{server.once('error',e=>reject(Object.assign(e,{result:domain('E42.io-error','listen failed')})));server.listen({host:'127.0.0.1',port:opts.port??0,exclusive:true},resolve);});
  port=server.address().port;touch();
  return {server,port,url:'http://127.0.0.1:'+port+'/#token='+token,close,closed,cleanup:()=>{if(!flight)io.closeStaging(staging);}};
}
export function redact(s,token){
  const line=String(s).replace(/#token=[a-f0-9]{48}/gi,'#token=<redacted>');
  return token?line.replaceAll(token,'<redacted>'):line;
}
export async function startWizard(opts){
  const h=await createWizardServer(opts);
  process.stdout.write(JSON.stringify({tool:io.TOOL.name,version:io.TOOL.version,command:'wizard',status:'LISTENING',exitCode:0,findings:[],url:h.url,port:h.port,pid:process.pid})+'\n');
  if(opts.open!==false){
    const opener=opts.opener??(process.platform==='win32'?{cmd:'rundll32.exe',args:['url.dll,FileProtocolHandler']}:{cmd:process.platform==='darwin'?'open':'xdg-open',args:[]});
    let reported=false;
    const report=message=>{if(!reported)(opts.stderr??(s=>process.stderr.write(s)))(redact(message+'; open the URL printed on stdout, or rerun with --no-open\n',h.url.split('#token=')[1]));reported=true;};
    try{
      const child=spawn(opener.cmd,[...opener.args,h.url],{shell:false,detached:true,windowsHide:true,stdio:'ignore'});
      child.on('error',e=>report('browser launch failed ('+(/^[A-Z][A-Z0-9_]{1,31}$/.test(e.code)?e.code:'UNKNOWN')+')'));
      child.on('exit',(code,signal)=>{if(code!==0)report('browser opener exited ('+(Number.isInteger(code)?code:/^SIG[A-Z0-9]{1,14}$/.test(signal)?signal:'UNKNOWN')+')');});
      child.unref();
    }catch{report('browser launch failed (UNKNOWN)');}
  }
  const write=opts.stderr??(s=>process.stderr.write(s));
  const signalHandlers=new Map(['SIGINT','SIGTERM'].map(sig=>[sig,()=>h.close(sig)]));
  for(const [sig,fn] of signalHandlers)process.on(sig,fn);
  const fatal=()=>{process.exitCode=70;h.close('error');};
  process.once('uncaughtException',fatal);
  process.once('exit',h.cleanup);
  try{
    const reason=await h.closed;
    write('wizard closed ('+reason+')\n');
    if(process.argv[1] && path.resolve(process.argv[1])===path.resolve(io.TOOL_ROOT,'tools','cli.mjs')){
      setTimeout(()=>process.exit(process.exitCode??0),5000).unref();
    }
  }finally{
    for(const [sig,fn] of signalHandlers)process.off(sig,fn);
    process.off('uncaughtException',fatal);process.off('exit',h.cleanup);
  }
}
