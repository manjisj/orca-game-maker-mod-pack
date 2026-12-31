// v3.7.7 (BL-7): what the skill step of the wizard shows for one skill, in both page languages: its name once, a short intro and one sentence that says
// when to use it. The page only prints these fields. Read-only: nothing here writes, and a skill's id, command and stored selection never change.
//
// ROWS holds a text written from the skill's own SKILL.md description, with the first 12 hex digits of the sha256 of that description. It is used
//   as it is   when the installed description is still the same text (also for a copy under another name), or the pack skill is not installed
//   with NOTE  when the text differs but the skill surely is that skill: a pack skill of a readable lock, or a system skill known by lock or marker
// Any other skill shows its own description untranslated, as scanSkills allows it. A skill without one, or with a hidden one, gets no sentence.
import fs from 'node:fs';
import { expandHome, joinP, cmpKey, fwd, isAbs } from './paths.mjs';
import { sha256 } from './canonical-json.mjs';
import { parseSkillDescription, scanSkills, plainText, accountText, HEAD_BYTES, SKILL_NAME } from './skillsets.mjs';

const both = (ko, en) => ({ ko, en });
const NOTE = both(' (이 설명을 쓴 뒤에 스킬 원문이 바뀌었습니다.)', ' (The skill has changed its own description since this was written.)');
/** Page groups in order: [id, Korean name, English name, skills]. A pack skill in none of them goes to an extra group of its category. */
export const GROUPS = [
  ['unity', '유니티 (Unity)', 'Unity',
    'unity-csharp-scripting unity-physics unity-input-system unity-animation unity-navmesh unity-scriptableobjects unity-tilemap-2d unity-build-pipeline unity-build-size'],
  ['genre', '장르별 설계', 'Genres',
    'platformer rpg roguelike card-game fps-shooter puzzle survival-crafting tower-defense visual-novel'],
  ['core', '핵심 시스템 · AI · 물리', 'Core Systems · AI · Physics',
    'router game-ai ai-behavior-trees-utility-ai camera-systems dialogue-systems input-systems level-design physics-tuning procedural-gen save-systems performance-optimization'],
  ['feel', '연출 · 아트 · 오디오 · UI', 'Feel · Art · Audio · UI',
    'game-feel create-game-assets shader-programming audio-design game-ui-ux'],
  ['ship', '기획 · 프로토타입 · 배포', 'Design · Prototype · Publish',
    'game-docs prototype-fast game-jam steam-publish itch-publish'],
];
/** Skills of an engine this pack does not set up: the page describes them, but no shipped text spells out such a name as something to load (T-SK-05). */
const engine = (name, rows) => Object.fromEntries(Object.entries(rows).map(([k, r]) => [name + '-' + k, r]));
/** id: [hash, sentence ko, sentence en, short intro ko, short intro en, name ko, name en]. Without a name the id is the name; without an intro the id is shown beside the name. */
export const ROWS = {
  'ai-behavior-trees-utility-ai': ['0e0d7cdae09f', '행동 트리나 유틸리티 점수로 NPC의 행동을 짜거나, 적이 시야를 놓치고도 계속 쫓고 선택을 자꾸 뒤집을 때 씁니다.', 'Use when you build NPC behavior trees or utility scoring, or an enemy keeps chasing after losing sight.', '', '', '행동트리/유틸리티 AI', 'BT / Utility AI'],
  'audio-design': ['02bfcce0362f', '게임 소리의 크기와 균형을 맞추거나, 전투에 따라 바뀌는 음악과 단조로운 발소리를 다듬을 때 씁니다.', 'Use when you mix a game, make music react to combat, or fix repetitive footsteps and a mix that clips.', '', '', '오디오/믹싱', 'Audio / Mixing'],
  'camera-systems': ['a3f32ef24423', '따라가는 카메라, 1인칭 시점, 화면 분할을 만들거나 카메라가 떨리고 벽을 뚫을 때 씁니다.', 'Use for follow, orbit, first-person or split-screen cameras, or when a camera jitters or clips through walls.', '', '', '카메라', 'Camera'],
  'card-game': ['af42d394a40b', '카드 게임이나 덱빌더의 카드 데이터, 효과 처리, 덱 섞기를 설계할 때 씁니다.', 'Use when you design a card game or deckbuilder: card data, effect handling, deck zones and shuffles.', '', '', '카드/덱빌더', 'Card/Deckbuilder'],
  'create-game-assets': ['76e51f13732d', '스프라이트, 타일셋, 아이콘 같은 게임 그림을 만들거나 구하고 품질과 라이선스를 확인할 때 씁니다.', 'Use when you make, generate or source sprites, tilesets, icons and textures, and check their quality and licences.', '', '', '게임 아트', 'Game Art'],
  'dialogue-systems': ['d379e8f94562', '선택지와 조건이 있는 갈래 대화를 Ink, Yarn Spinner, JSON으로 구현할 때 씁니다.', 'Use when you implement branching dialogue with choices and conditions in Ink, Yarn Spinner or JSON.', '', '', '대화 시스템', 'Dialogue'],
  'fps-shooter': ['dbc499588b40', '1인칭 슈팅의 무기, 피해량, 반동, 명중 판정을 설계하거나 총이 약하게 느껴질 때 씁니다.', 'Use when you design first-person shooter weapons, damage, recoil and hit checks, or when guns feel weak.', '1인칭 슈팅 전투 설계', 'First-person gunplay', 'FPS 슈터', 'FPS Shooter'],
  'game-ai': ['5d00194070f6', '적과 NPC의 순찰, 추격, 길 찾기를 만들거나 어떤 AI 방식이 맞는지 고를 때 씁니다.', 'Use for enemy and NPC patrol, chase and pathfinding, or to choose which AI approach fits.', '적과 NPC의 판단과 길 찾기', 'Enemy and NPC decisions', '게임 AI', 'Game AI'],
  'game-docs': ['d4e484b02eb2', '게임 기획서(GDD)나 기능 설명서를 쓰거나, 코드가 바뀐 뒤 문서를 맞출 때 씁니다.', 'Use when you draft a game design document or feature note, or update the docs after a code change.', '', '', '기획 문서(GDD)', 'Game Docs (GDD)'],
  'game-feel': ['d6ff86ef3ca6', '이미 동작하는 조작이나 타격이 밋밋해서 화면 흔들림, 멈칫 효과, 넉백으로 손맛을 더할 때 씁니다.', 'Use when a working mechanic feels flat and needs screen shake, hit-stop, tweens or knockback.', '타격감과 손맛 더하기', 'Shake, hit-stop, knockback', '타격감/연출', 'Game Feel'],
  'game-jam': ['eacf227818ed', '마감이 정해진 게임잼에서 범위를 정하고 뺄 것을 고르며 제출까지 진행할 때 씁니다.', 'Use when you plan a game jam entry against a deadline, from scope and cut list to submission.', '마감 있는 게임잼 진행', 'Plan and ship a jam entry', '게임잼', 'Game Jam'],
  'game-ui-ux': ['3905395f625f', '게임 화면 표시(HUD)와 메뉴 흐름을 설계하거나 화면 크기와 패드 조작에 맞출 때 씁니다.', 'Use when you design a HUD or menu flow, or adapt it to screen sizes, safe areas and controllers.', 'HUD와 메뉴 흐름 설계', 'HUD and menu flow', '게임 UI/UX', 'Game UI/UX'],
  'input-systems': ['0f284f7ab11c', '패드 지원, 키 변경 메뉴, 입력 버퍼를 설계하거나 스틱 쏠림과 입력 누락을 고칠 때 씁니다.', 'Use for controller support or a rebind menu, or when a stick drifts or a press is dropped.', '', '', '입력 구조', 'Input Architecture'],
  'itch-publish': ['fe037c608f1b', 'butler로 게임을 itch.io에 올리거나 업데이트하고, 웹 빌드가 열리지 않을 때 씁니다.', 'Use when you upload or update a game on itch.io with butler, or its web build does not open.', '', '', 'itch.io 배포', 'itch.io Publish'],
  'level-design': ['301048d2a6be', '레벨의 구조와 진행 순서를 짜거나, 이용자가 길을 잃거나 열쇠가 잠긴 문 뒤에 있을 때 씁니다.', 'Use when you lay out a level and its gates, or when players get lost or a key sits behind its own door.', '레벨 구조와 진행 순서', 'Layout, gates and pacing', '레벨 디자인', 'Level Design'],
  'performance-optimization': ['6a7a5e07232e', '프레임이 낮거나 끊길 때 원인을 측정해서 찾고 가장 효과가 큰 것부터 고칠 때 씁니다.', 'Use for low frame rate or stutter: measure the cause first, then apply the biggest fix.', '', '', '성능 최적화', 'Performance'],
  'physics-tuning': ['7fbbd0009ff6', '물체가 떨리거나 빠른 물체가 벽을 뚫을 때, 또는 물리 느낌이 어색할 때 씁니다.', 'Use when bodies jitter, fast objects pass through walls, or the physics feels floaty.', '떨림과 벽 뚫림 조정', 'Jitter and tunnelling fixes', '물리 튜닝', 'Physics Tuning'],
  platformer: ['4be567de4c14', '2D 플랫포머의 점프, 대시, 체크포인트, 발판 간격을 설계하거나 조작감을 다듬을 때 씁니다.', 'Use when you design 2D platformer jumps, dashes, checkpoints and gaps, or fix floaty controls.', '2D 점프 액션 설계', '2D jumps, dashes and levels', '플랫포머', 'Platformer'],
  'procedural-gen': ['5015eac2d87f', '던전, 지형, 전리품을 규칙과 시드로 자동 생성할 때 씁니다.', 'Use when you generate dungeons, terrain or loot from rules and a seed.', '던전과 지형 자동 생성', 'Dungeons, terrain and loot', '절차적 생성', 'Procedural Gen'],
  'prototype-fast': ['ce8c758f4c6b', '아이디어 하나가 재미있는지 빨리 확인할 시험용 게임을 만들 때 씁니다.', 'Use when you want a quick throwaway build that shows whether one idea is fun.', '', '', '빠른 프로토타입', 'Fast Prototype'],
  puzzle: ['3683d6dcfa2e', '매치3, 소코반, 노노그램 같은 퍼즐의 규칙, 되돌리기, 풀이 가능 여부를 설계할 때 씁니다.', 'Use when you design match-3, Sokoban or nonogram style puzzles, with undo and solvable levels.', '격자와 논리 퍼즐 설계', 'Grid and logic puzzles', '퍼즐', 'Puzzle'],
  roguelike: ['794eadc3dce1', '한 판씩 도전하는 로그라이크의 진행 구조, 영구 사망, 판 사이의 성장을 설계할 때 씁니다.', 'Use when you design run-based games: run structure, permadeath and progress between runs.', '한 판 단위 진행 설계', 'Runs, permadeath, progress', '로그라이크', 'Roguelike'],
  router: ['db3f9e1b0fd8', '게임 개발 요청에 어떤 스킬이 맞는지 모를 때, 엔진과 작업을 보고 알맞은 스킬을 골라 줍니다.', 'Use when you are unsure which game skill fits: it detects the engine and the task and picks the skill.', '맞는 스킬 골라 주기', 'Picks the right skill', '스킬 라우터', 'Skill Router'],
  rpg: ['96a5d2936ee7', 'RPG의 능력치, 경험치 곡선, 피해 공식, 장비, 퀘스트를 설계할 때 씁니다.', 'Use when you design RPG stats, XP curves, damage formulas, equipment and quests.', '능력치와 성장 설계', 'Stats, XP and equipment', 'RPG', 'RPG'],
  'save-systems': ['257e7b9e5237', '저장과 불러오기를 만들거나, 저장 파일이 깨지거나 패치 뒤에 열리지 않을 때 씁니다.', 'Use when you add save and load, or when saves corrupt after a crash or break after a patch.', '저장 슬롯과 자동 저장', 'Slots, autosave, migration', '저장/불러오기', 'Save Systems'],
  'shader-programming': ['bfe80e752b27', '디졸브, 외곽선, 후처리 같은 효과의 계산 원리가 필요하거나 GLSL을 HLSL로 옮길 때 씁니다.', 'Use when you need the math behind dissolve, outline or post effects, or port GLSL to HLSL.', '', '', '셰이더', 'Shaders'],
  'steam-publish': ['7992f087b12c', '게임을 Steam에 올리거나 업데이트하고 심사와 출시 예정 페이지를 준비할 때 씁니다.', 'Use when you upload or update a game on Steam, or prepare store review and the Coming Soon page.', 'Steam 업로드와 심사', 'Upload, review and release', 'Steam 배포', 'Steam Publish'],
  'survival-crafting': ['4d1e3924ab14', '채집, 제작, 허기, 기지 건설이 있는 생존 게임의 흐름을 설계할 때 씁니다.', 'Use when you design survival loops: gathering, crafting, hunger and base building.', '채집과 제작 흐름 설계', 'Gathering, crafting, needs', '생존/제작', 'Survival/Crafting'],
  'tower-defense': ['7770f983b64e', '타워 디펜스의 적 경로, 웨이브 난이도, 타워 균형, 골드 수급을 설계할 때 씁니다.', 'Use when you design tower defense paths, wave difficulty, tower balance and the gold economy.', '웨이브와 타워 균형', 'Waves, towers and gold', '타워 디펜스', 'Tower Defense'],
  'unity-animation': ['965581e319a8', 'Unity Animator의 상태 전환과 블렌드를 연결하거나, 전환이 늦고 발이 미끄러질 때 씁니다.', 'Use when you wire Unity Animator states and blends, or when a transition lags or feet slide.', '', '', '애니메이션', 'Animation'],
  'unity-build-pipeline': ['878058ad62a4', 'Unity 빌드를 자동화하거나, 빌드한 게임에서만 오류가 날 때 씁니다.', 'Use when you automate a Unity build, or an error appears only in the built player.', '', '', '빌드 파이프라인', 'Build Pipeline'],
  'unity-build-size': ['c33af89e5883', 'Unity 빌드 용량이 너무 커서 무엇이 차지하는지 찾아 줄일 때 씁니다.', 'Use when a Unity build or download is too big and you need to find and shrink what fills it.', '', '', '빌드 용량', 'Build Size'],
  'unity-csharp-scripting': ['655a545d9d54', 'Unity C# 스크립트를 쓰거나 고칠 때, 또는 스크립트 누락과 메모리 급증을 해결할 때 씁니다.', 'Use when you write or fix Unity C# scripts, including missing scripts and memory spikes.', '', '', 'C# 스크립트', 'C# Scripting'],
  'unity-input-system': ['c36e9f9cebfb', 'Unity Input System으로 조작을 연결하거나, 입력이 먹지 않거나 메뉴 뒤에서 반응할 때 씁니다.', 'Use when you wire Unity Input System controls, or input does nothing or fires under a menu.', '', '', '입력 시스템', 'Input System'],
  'unity-navmesh': ['34a57984f0eb', 'Unity에서 적이 길을 찾아 쫓거나 순찰하게 하거나, 캐릭터가 움직이지 않을 때 씁니다.', 'Use when a Unity enemy should chase or patrol, or an agent will not move or finds only part of a path.', '', '', '내비메시', 'NavMesh'],
  'unity-physics': ['9c732cb8e8dc', 'Unity에서 물체가 바닥을 뚫거나 충돌 이벤트가 오지 않을 때, 힘과 레이캐스트를 다룰 때 씁니다.', 'Use when Unity objects fall through the floor or triggers never fire, and for forces and raycasts.', '', '', '물리', 'Physics'],
  'unity-scriptableobjects': ['fd4c93b5f4fd', 'Unity에서 아이템과 카드 같은 자료를 자산 파일로 분리하거나 싱글턴을 없앨 때 씁니다.', 'Use when you move Unity items, cards or settings into data assets, or replace singletons.', '', '', '데이터 자산', 'ScriptableObjects'],
  'unity-tilemap-2d': ['dce70907f02e', 'Unity에서 2D 타일맵을 칠하거나 바꾸고, 타일 틈과 충돌 문제를 고칠 때 씁니다.', 'Use when you paint or change Unity 2D tilemaps, or fix gaps and tile collisions.', '', '', '2D 타일맵', '2D Tilemap'],
  'visual-novel': ['004ec734543b', '비주얼 노벨의 갈래와 엔딩, 저장, 지난 대사, 건너뛰기를 만들 때 씁니다.', 'Use when you build a visual novel: routes, endings, save-anywhere, backlog and skip.', '갈래 이야기와 엔딩', 'Routes, endings and backlog', '비주얼 노벨', 'Visual Novel'],
  'game-loop': ['11697df54365', '짧은 아이디어로 완성된 게임 하나를 만들거나, 기존 게임을 반복해서 플레이하며 개선할 때 씁니다.', 'Use when you want a whole playable game from a short idea, or repeated playtest and polish rounds.', '아이디어로 게임 완성', 'A whole game from an idea'],
  'game-visuals': ['67af2a5e1e11', '비 오는 느낌, 젖은 거리의 반사, 영화 같은 분위기처럼 원하는 화면을 조명과 효과로 옮길 때 씁니다.', 'Use when you describe a look, such as rainy or cinematic, and need lighting, materials and particles for it.', '원하는 화면 분위기 내기', 'Turn a mood into a look'],
  'love2d-core': ['cb50336daff8', 'Lua의 LÖVE로 2D 게임을 만들거나, 파란 오류 화면과 흐린 도트를 고칠 때 씁니다.', 'Use when you make a 2D game with LÖVE, or fix the blue error screen or blurry pixel art.', 'LÖVE 게임 제작', 'LÖVE games in Lua'],
  'web-game-playtest': ['2715b0af900d', '브라우저 게임을 실제로 조작해 보며 화면과 오류로 동작을 확인할 때 씁니다.', 'Use when you check a playable web build with real inputs, screenshots and browser errors.', '웹 게임 플레이 시험', 'Playtest a web game'],
  'orca-cli': ['17d5d803264d', 'Orca의 작업 폴더, 터미널, 내장 브라우저를 명령으로 다루거나 작업을 다른 에이전트에게 넘길 때 씁니다.', 'Use when you control Orca worktrees, terminals or its browser by command, or hand work to another agent.', 'Orca 명령으로 조작', 'Control Orca by command'],
  orchestration: ['8f5d188893d7', '작업을 여러 Orca 작업자에게 나눠 맡기고 결과를 받을 때 씁니다.', 'Use when you split work across separate Orca worker agents and collect their results.', '작업 나눠 맡기기', 'Split work across workers'],
  'orca-computer-use': ['fffa2324f67b', '명령만으로는 할 수 없고 앱 창을 직접 눌러야 하는 작업을 뒤에서 처리할 때 씁니다.', 'Use when a task needs clicks or typing in an app window that no command can reach.', '앱 창 대신 조작', 'Operate app windows'],
  'computer-use': ['fffa2324f67b', '명령만으로는 할 수 없고 앱 창을 직접 눌러야 하는 작업을 뒤에서 처리할 때 씁니다.', 'Use when a task needs clicks or typing in an app window that no command can reach.', '앱 창 대신 조작', 'Operate app windows'],
  'find-skills': ['ae20b48793b1', '필요한 기능을 가진 스킬이 있는지 찾아보고 설치할 때 씁니다.', 'Use when you want to find and install a skill for something you need.', '필요한 스킬 찾기', 'Find and install skills'],
  ...engine('bevy', {
    ecs: ['10dd230d3a76', 'Rust의 Bevy 엔진으로 게임을 만들거나, 시스템 충돌과 이전 버전 코드 오류를 고칠 때 씁니다.', 'Use when you build a Rust game with Bevy, or fix query conflicts and code from older versions.', 'Rust Bevy 게임 제작', 'Bevy games in Rust'],
  }),
  ...engine('defold', {
    core: ['2e843407060f', 'Defold로 Lua 게임을 만들거나, 입력과 메시지가 전달되지 않을 때 씁니다.', 'Use when you build a Defold game in Lua, or input or messages do not arrive.', 'Defold 게임 제작', 'Defold games in Lua'],
  }),
  ...engine('ebitengine', {
    game: ['0355cbb9d3f9', 'Go의 Ebitengine으로 2D 게임을 만들거나, 도트가 흐리고 입력이 빠질 때 씁니다.', 'Use when you make a 2D game in Go with Ebitengine, or see blurry pixels or missed key presses.', 'Go 2D 게임 제작', '2D games in Go'],
  }),
  ...engine('godot', {
    '2d-movement': ['804b247df6f6', 'Godot에서 2D 캐릭터의 이동과 점프를 만들거나, 캐릭터가 움직이지 않고 바닥을 뚫을 때 씁니다.', 'Use when you build 2D movement in Godot, or a character will not move or falls through the floor.', 'Godot 2D 이동과 점프', '2D run and jump'],
    '3d-essentials': ['987058fcc0eb', 'Godot에서 3D 장면을 꾸미거나, 화면이 검고 하얗게 뜨거나 물체가 보이지 않을 때 씁니다.', 'Use when you set up a Godot 3D scene, or it renders black, washed out or with missing meshes.', 'Godot 3D 장면 구성', 'Godot 3D scene setup'],
    animation: ['95b8e75a6d60', 'Godot에서 애니메이션과 트윈을 연결하거나, 애니메이션이 재생되지 않을 때 씁니다.', 'Use when you wire Godot animations and tweens, or an animation will not play.', 'Godot 애니메이션', 'Play animations and tweens'],
    audio: ['076827b776dd', 'Godot에서 효과음, 음악, 음량 조절을 넣거나, 소리가 안 나거나 끊길 때 씁니다.', 'Use when you add sound, music or volume sliders in Godot, or a sound is silent or cut off.', 'Godot 소리 재생', 'Godot sound playback'],
    csharp: ['00f1bb6c9bdb', 'Godot에서 C#으로 개발하거나 GDScript를 C#으로 옮기고, 빌드가 실패할 때 씁니다.', 'Use when you write C# in Godot, port GDScript to C#, or a C# build or export fails.', 'Godot C# 개발', 'C# in Godot'],
    export: ['272695052917', 'Godot 게임을 PC, 웹, Android용으로 내보내거나, 웹 빌드가 빈 화면일 때 씁니다.', 'Use when you export a Godot game for desktop, web or Android, or the web build is blank.', 'Godot 내보내기', 'Godot exports'],
    gdscript: ['b699fd67045f', 'GDScript 코드를 쓰거나 해석 오류를 고치고, Godot 3 코드를 4로 옮길 때 씁니다.', 'Use when you write GDScript, fix parse errors, or port Godot 3 code to 4.', 'GDScript 작성과 오류 해결', 'GDScript code and errors'],
    'gdscript-headless-testing': ['15138cfb179a', 'Godot 게임의 시험을 화면 없이 자동으로 돌리거나, 오류가 있는데도 통과로 나올 때 씁니다.', 'Use when you run Godot tests in CI without a window, or a run hangs or passes despite errors.', 'Godot 자동 시험', 'Godot tests in CI'],
    multiplayer: ['6bc6728664d0', 'Godot으로 온라인이나 같은 네트워크 협동 게임을 만들거나, 상태가 동기화되지 않을 때 씁니다.', 'Use when you add online or LAN play in Godot, or RPCs are rejected or state does not sync.', 'Godot 멀티플레이', 'Online and LAN play'],
    'nodes-scenes': ['80f39f8e5162', 'Godot 장면을 나누고 총알이나 적을 생성하거나, 노드를 찾지 못하는 오류가 날 때 씁니다.', 'Use when you structure Godot scenes and spawn objects, or see node-not-found and broken path errors.', 'Godot 장면 구조', 'Godot scene structure'],
    physics: ['de8cf3bcacf8', 'Godot에서 충돌과 레이캐스트를 다루거나, 물체가 서로 통과하고 충돌 신호가 오지 않을 때 씁니다.', 'Use when you work with Godot collisions and raycasts, or objects pass through each other.', 'Godot 충돌과 물리', 'Godot collisions'],
    resources: ['f904b81458ac', 'Godot에서 아이템과 적 설정을 자료로 관리하거나, 적 하나를 고치면 모두 바뀔 때 씁니다.', 'Use when you keep Godot items or enemy settings as data, or editing one enemy changes them all.', 'Godot 게임 자료 관리', 'Godot data resources'],
    shaders: ['a7edd70a00bc', 'Godot 셰이더를 쓰거나, 컴파일 오류와 색이 이상한 효과를 고칠 때 씁니다.', 'Use when you write a Godot shader, or fix a shader error or an effect that looks wrong.', 'Godot 셰이더 작성', 'Write and fix shaders'],
    'signals-groups': ['8a00add303a1', 'Godot에서 노드끼리 신호로 소통하게 하거나, 처리 함수가 두 번 불리거나 불리지 않을 때 씁니다.', 'Use when Godot nodes must talk through signals, or a handler fires twice or never.', 'Godot 신호 연결', 'Godot signals'],
    tilemap: ['e14a3331557c', 'Godot에서 2D 타일 레벨을 만들거나, 타일에 충돌이 없고 다른 칸이 눌릴 때 씁니다.', 'Use when you build 2D tile levels in Godot, or tiles lack collision or clicks hit the wrong cell.', 'Godot 타일맵', 'Godot tile maps'],
    'ui-control': ['fc62cca7415f', 'Godot으로 메뉴와 HUD를 만들거나, 창 크기를 바꾸면 화면이 겹치고 밀릴 때 씁니다.', 'Use when you build Godot menus and HUDs, or the UI overlaps or drifts on resize.', 'Godot 메뉴와 HUD', 'Godot menus and HUD'],
  }),
  ...engine('phaser', {
    'arcade-physics': ['db0af9e9632b', 'Phaser에서 이동과 충돌을 만들거나, 물체가 벽을 통과할 때 씁니다.', 'Use when you build movement and collisions in Phaser, or bodies pass through walls.', 'Phaser 이동과 충돌', 'Phaser movement, collisions'],
    core: ['013695abad3a', 'Phaser로 웹 게임을 시작하거나, 화면이 검거나 불러온 그림이 없을 때 씁니다.', 'Use when you set up a Phaser web game, or see a black screen or missing assets.', 'Phaser 웹 게임 구성', 'Phaser game setup'],
  }),
  ...engine('pixijs', {
    rendering: ['358635ec95a2', 'PixiJS로 2D 웹 게임을 그리거나, 빈 화면이 나오고 클릭이 먹지 않을 때 씁니다.', 'Use when you render a 2D web game with PixiJS, or the canvas is blank or clicks do not fire.', 'PixiJS 2D 그리기', 'PixiJS 2D rendering'],
  }),
  ...engine('pygame', {
    core: ['c05398885acd', 'Python의 pygame으로 2D 게임을 만들거나, 창이 응답하지 않고 PC마다 속도가 다를 때 씁니다.', 'Use when you make a 2D game with pygame, or the window stops responding or speed differs per PC.', 'Python 2D 게임 제작', '2D games in Python'],
  }),
  ...engine('roblox', {
    characters: ['9184a01368f9', 'Roblox 캐릭터의 생성, 재등장, 도구를 다루거나, 재등장 뒤 스크립트가 멈출 때 씁니다.', 'Use when you script Roblox characters and tools, or a script breaks after respawn.', 'Roblox 캐릭터', 'Spawn, respawn and tools'],
    datastores: ['77376b044712', 'Roblox에서 이용자 자료를 저장하거나, 자료가 사라지고 아이템이 복제될 때 씁니다.', 'Use when you save Roblox player data, or data is lost or items duplicate.', 'Roblox 자료 저장', 'Roblox data saving'],
    luau: ['433600208703', 'Roblox의 Luau 스크립트를 쓰거나, 스크립트가 실행되지 않고 값이 비어 있을 때 씁니다.', 'Use when you write Roblox Luau scripts, or a script does not run or a value is nil after joining.', 'Roblox Luau 작성', 'Roblox Luau scripts'],
    networking: ['0fe19ec38c39', 'Roblox에서 서버와 이용자 사이의 통신을 만들거나, 부정 이용을 막을 때 씁니다.', 'Use when you build Roblox client-server messages, or stop exploiters from abusing them.', 'Roblox 통신과 부정 방지', 'Roblox remotes, anti-exploit'],
    physics: ['88f70b8432fc', 'Roblox에서 물체와 충돌, 레이캐스트를 다루거나, 떨림과 벽 통과를 고칠 때 씁니다.', 'Use when you work with Roblox parts, collisions and raycasts, or fix jitter and tunnelling.', 'Roblox 물리와 충돌', 'Parts, collisions, raycasts'],
    'simulator-economy': ['2975e9293431', 'Roblox 시뮬레이터나 방치형 게임의 업그레이드 가격, 수입, 환생 속도를 계산할 때 씁니다.', 'Use when you set upgrade costs, income and rebirth pacing for Roblox simulator or idle games.', 'Roblox 게임 경제 계산', 'Roblox game economies'],
    'studio-workflow': ['c43e6873919c', 'Roblox Studio에서 스크립트와 자산을 둘 위치를 정하거나 플레이 시험 방식을 고를 때 씁니다.', 'Use when you decide where scripts and assets belong in Roblox Studio, or which playtest mode to use.', 'Roblox Studio 작업 정리', 'Where scripts and assets go'],
    ui: ['00c826672699', 'Roblox에서 HUD, 상점, 설정 메뉴를 만들거나, 휴대폰에서 화면이 잘릴 때 씁니다.', 'Use when you build Roblox HUDs, shops or menus, or the UI clips on phones or resets on respawn.', 'Roblox 화면과 메뉴', 'Roblox HUD and menus'],
  }),
  ...engine('threejs', {
    'gltf-loading': ['275f9b848b01', 'three.js에 3D 모델을 불러오고 움직이거나, 모델이 안 보이고 애니메이션이 멈춰 있을 때 씁니다.', 'Use when you load and animate 3D models in three.js, or a model is invisible or never moves.', 'three.js 3D 모델', 'three.js models'],
    'materials-lighting': ['3342515daa23', 'three.js에서 재질과 조명, 그림자를 다루거나, 물체가 검거나 하얗게 뜰 때 씁니다.', 'Use when you set three.js materials, lights and shadows, or a mesh renders black or washed out.', 'three.js 재질과 조명', 'three.js lighting'],
    'scene-setup': ['6c8f08f2fa4a', 'three.js로 3D 장면을 시작하거나, 화면이 검거나 아무것도 움직이지 않을 때 씁니다.', 'Use when you start a three.js 3D scene, or the canvas is black or nothing animates.', 'three.js 장면 시작', 'Start a 3D web scene'],
  }),
  ...engine('unreal', {
    'behavior-trees': ['bd4795900663', 'Unreal에서 적 AI를 행동 트리로 만들거나, AI가 가만히 서 있을 때 씁니다.', 'Use when you build Unreal enemy AI with Behavior Trees, or an AI just stands there.', 'Unreal 적 AI', 'Unreal enemy AI'],
    blueprints: ['bff8d2e046c3', 'Unreal 블루프린트를 만들거나 서로 연결하고, 형 변환 실패와 컴파일 오류를 고칠 때 씁니다.', 'Use when you build or connect Unreal Blueprints, or fix failed casts and compile errors.', 'Unreal 블루프린트', 'Visual scripting'],
    'cpp-gameplay': ['1cdb03b706d2', 'Unreal C++로 게임 코드를 쓰거나, 연결 오류와 헤더 도구 오류를 고칠 때 씁니다.', 'Use when you write Unreal gameplay code in C++, or fix linker and header tool errors.', 'Unreal C++ 개발', 'Unreal C++ gameplay'],
    'enhanced-input': ['240c087b73d1', 'Unreal에서 이동과 발사 같은 조작을 연결하거나, 재등장 뒤 입력이 멈출 때 씁니다.', 'Use when you wire move, look or fire in Unreal, or input does nothing or stops after respawn.', 'Unreal 입력 연결', 'Unreal input'],
    niagara: ['eeb2d08a04fe', 'Unreal에서 총구 화염과 폭발 같은 입자 효과를 만들거나, 효과가 보이지 않을 때 씁니다.', 'Use when you make Unreal particle effects, or an effect does not show or never stops.', 'Unreal 입자 효과', 'Unreal particle effects'],
    packaging: ['68b9ddda1c09', 'Unreal 게임을 배포용으로 묶거나, 묶은 게임이 검은 화면이고 맵이 없을 때 씁니다.', 'Use when you package an Unreal game, or the packaged game shows a black screen or lacks a map.', 'Unreal 배포 빌드', 'Release builds'],
  }),
};
const rowOf = (id) => (Object.hasOwn(ROWS, id) ? ROWS[id] : null);
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const korean = (s) => /[가-힣]/.test(s);
/** Hash of the description on disk, '' when there is none or it cannot be read. The text itself is never passed on: only scanSkills decides what may be shown. */
function hashOf(root, id) {
  let fd;
  try { fd = fs.openSync(joinP(joinP(root, id), 'SKILL.md'), 'r'); const b = Buffer.alloc(HEAD_BYTES), n = fs.readSync(fd, b, 0, HEAD_BYTES, 0); const d = parseSkillDescription(b.subarray(0, n).toString('utf8')); return d && sha256(d).slice(0, 12); }
  catch { return ''; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
/** v3.8.1 Korean texts the user keeps for skills of a project: <orcaHome>/.gmmp-runtime/skill-descriptions.ko.json, then <projectRoot>/.gmmp-skill-i18n.ko.json,
 *  whose entries win. Form: {"schemaVersion": 1, "skills": {"<skill>": {"short": "...", "description": "..."}}}. Only read, never fetched. A file that is
 *  missing, a link, too large or not of this form counts as empty; an entry that names an account, an e-mail address or a home folder is left out. */
export const KO_MAX = 65536;
const PERSONAL = /\S@[^\s@]*\.\S|[A-Za-z]:[\\/]+Users[\\/]|\/(?:home|Users)\//i, cap = (s, n) => { const a = [...s]; return a.length > n ? a.slice(0, n - 1).join('') + '…' : s; };
const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
function koFile(root, folders, name) {
  let fd;
  try {
    // the folder of the home or of the project is trusted wherever it really is; below it no folder and no file may be a link or have a second name
    let dir = fwd(fs.realpathSync.native(expandHome(root)));
    if (!isAbs(expandHome(root)) || !isAbs(dir)) return {};
    for (const n of folders) { dir = joinP(dir, n); const s = fs.lstatSync(dir); if (!s.isDirectory() || s.isSymbolicLink() || cmpKey(fwd(fs.realpathSync.native(dir))) !== cmpKey(dir)) return {}; }
    const at = joinP(dir, name), st = fs.lstatSync(at, { bigint: true });
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1n || st.size > KO_MAX) return {};
    fd = fs.openSync(at, 'r');
    const now = fs.fstatSync(fd, { bigint: true }), b = Buffer.alloc(KO_MAX + 1), n = fs.readSync(fd, b, 0, KO_MAX + 1, 0);
    if (!now.isFile() || now.ino !== st.ino || now.dev !== st.dev || n > KO_MAX) return {}; // replaced or grown since the look above
    const doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, n)));
    return obj(doc) && doc.schemaVersion === 1 && obj(doc.skills) ? doc.skills : {};
  } catch { return {}; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
/** isHidden: (text) => the text names an account, the rule of the scan that lists the skills, beside the general one. Both see the whole texts as written and
 *  without their signs, before anything is shortened. */
export function loadLocalKoMap({ projectRoot = null, orcaHome = null, isHidden = () => false } = {}) {
  const out = {}, named = accountText(), text = (v) => (typeof v === 'string' ? v : ''), secret = (s) => PERSONAL.test(s) || named(s) || isHidden(s);
  for (const skills of [orcaHome ? koFile(orcaHome, ['.gmmp-runtime'], 'skill-descriptions.ko.json') : {}, projectRoot ? koFile(projectRoot, [], '.gmmp-skill-i18n.ko.json') : {}]) {
    for (const [name, x] of Object.entries(skills)) {
      if (!SKILL_NAME.test(name) || !obj(x)) continue;
      const long = text(x.description), brief = text(x.short), description = plainText(long), short = plainText(brief);
      if (description && ![long, brief, description, short].some(secret)) out[name] = { description: cap(description, 240), ...(short ? { short: cap(short, 80) } : {}) };
    }
  }
  return out;
}
/** The written text {sub, tip} for a skill, or null. hash: hashOf (null: the skill is not installed). sure: the skill of that name surely is the one ROWS describes. */
function written(id, hash, sure) {
  const same = hash && Object.values(ROWS).find((r) => r[0] === hash), row = same || (hash === null || (hash && sure) ? rowOf(id) : null);
  if (!row) return null;
  const note = same || hash === null ? both('', '') : NOTE;
  return { sub: both(row[3], row[4]), tip: both(row[1] + note.ko, row[2] + note.en) };
}
/** {sub, tip} from the skill's own description, as its scanSkills entry gives it. */
function original(x) {
  if (!x?.detail) return { sub: both('', ''), tip: null };
  return { sub: both(x.description, x.description), tip: korean(x.detail) ? both(x.detail, 'Original text: ' + x.detail) : both('원문: ' + x.detail, x.detail) };
}
/** Adds the page fields to one readLiveSkillCatalog result: skillGroups for the pack, and sub and tip of every system and personal candidate. */
export function withIntros(cat, pin, { orcaHome = null, pins } = {}) {
  const at = pin?.canonicalRoot || '', dir = expandHome(at), pack = cat.skills.map((s) => s.name), installed = new Set(cat.installedSkills);
  const texts = new Map(pack.map((id) => [id, written(id, installed.has(id) ? hashOf(dir, id) : null, cat.fromLock)])), rest = new Set(pack.filter((id) => !texts.get(id)));
  // a pack skill without a written text goes through the same scan and privacy rules as every other skill. Everything else in the folder is left out:
  // it costs time, and a full folder would use up the number of skills one scan reads
  if (rest.size) {
    let others = [];
    try { others = fs.readdirSync(dir).filter((n) => !rest.has(n)); } catch { /* no folder: nothing is installed */ }
    const scan = scanSkills({ pin, official: others, orcaHome, sessionRoot: null, ...(pins ? { pins } : {}) }), seen = new Map([...scan.system, ...scan.personal].map((s) => [s.name, s]));
    for (const id of rest) texts.set(id, original(seen.get(id)));
  }
  const item = (id) => {
    const d = texts.get(id), row = rowOf(id), name = both(row?.[5] || id, row?.[6] || id);
    // one name per skill: the id stands beside a name only when it says something else
    const sub = (l) => [plain(name[l]) === plain(id) ? d.sub[l] : id, installed.has(id) ? '' : l === 'ko' ? '미설치' : 'not installed'].filter(Boolean).join(' · ');
    return { id, name, sub: both(sub('ko'), sub('en')), tip: d.tip, find: [id, name.ko, name.en, d.sub.ko, d.sub.en].join('\n').toLowerCase() };
  };
  const groups = GROUPS.map(([id, ko, en, list]) => ({ id, name: both(ko, en), items: list.split(' ').filter((n) => pack.includes(n)) })), known = new Set(GROUPS.flatMap((g) => g[3].split(' ')));
  for (const s of cat.skills) {
    if (known.has(s.name)) continue;
    const c = s.category || 'other';
    let g = groups.find((x) => x.id === c || x.id === 'ext-' + c);
    if (!g) groups.push(g = { id: 'ext-' + c, name: both('추가 분야 (' + c + ')', 'More skills (' + c + ')'), items: [] });
    g.items.push(s.name);
  }
  const candidate = (x) => {
    // a hidden description stays hidden: then nothing is written about the skill either
    const d = (x.detail && x.root === at && written(x.name, hashOf(dir, x.name), x.why === 'lock' || x.why === 'marker')) || original(x), kind = x.group === 'system' ? both('시스템 스킬', 'System skill') : x.session ? both('세션 폴더 스킬 (설명 숨김)', 'Session folder skill (description hidden)') : both('개인 스킬', 'Personal skill');
    const from = x.group === 'personal' && x.root !== at && !x.session ? ' · ' + x.root : '';
    return { ...x, sub: both((d.sub.ko || kind.ko) + from, (d.sub.en || kind.en) + from), tip: d.tip };
  };
  return { ...cat, skillGroups: groups.filter((g) => g.items.length).map((g) => ({ ...g, items: g.items.map(item) })), customCandidates: (cat.customCandidates || []).map(candidate), systemCandidates: (cat.systemCandidates || []).map(candidate) };
}
