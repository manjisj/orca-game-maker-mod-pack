---
name: {{MODE_ID}}
description: {{DISPLAY_NAME}} supervised mode. Use only on explicit request via {{TRIGGERS}}. Asking about the name or features is not a start approval.
---
# {{DISPLAY_NAME}} ({{MODE_ID}})

- PLAYBOOK: {{PLAYBOOK_PATH}}
- CONFIG: {{CONFIG_PATH}}
- Mode skills: {{MODE_DIR}}/skills/

Read the PLAYBOOK and config at these absolute paths, then follow the PLAYBOOK. They resolve the same whether this file is read in place or through a link. An explanation request is not a start approval. Domain work is routed by the installed `router` skill, never by this stub.
