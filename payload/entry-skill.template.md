---
name: {{MODE_ID}}
description: {{DISPLAY_NAME}} 감독형 협업 모드. 이용자가 {{TRIGGERS}}로 명시 요청할 때만 사용한다. 이름이나 기능 설명 요청은 작업 착수가 아니다.
---
# {{DISPLAY_NAME}} ({{MODE_ID}})

- PLAYBOOK: {{PLAYBOOK_PATH}}
- CONFIG: {{CONFIG_PATH}}
- Mode skills: {{MODE_DIR}}/skills/

Read the PLAYBOOK and config at these absolute paths, then follow the PLAYBOOK. They resolve the same whether this file is read in place or through a link. An explanation request is not a start approval. Domain work is routed by the installed `router` skill, never by this stub.
