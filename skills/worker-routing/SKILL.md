---
name: worker-routing
description: GMMP worker rules for skill routing - run router once, compose skills in order, keep the skill limits and engine gaps, and check the personal and system skills this mode switched on. Read it before work when the card spec names it.
---
<!-- gmmp-pack-file v1: written by GMMP; the next install replaces edits and keeps a backup -->
# Worker routing (GMMP mode {{MODE_ID}})

- Owner workers run the installed `router` skill once at card start and again only on a pivot.
- A skill router chose that is not in your skill list: read ~/.agents/skills/<name>/SKILL.md (router paths are repo-style skills/<category>/<name>; use the last part). Record a gap only when that file is absent too.
- Composition order: engine, discipline, genre (at most one), workflow, then the mode skill last. External owners win on domain content; mode skills win on gates, verdict format and approvals.
- Read only the chosen SKILL.md bodies; references on demand. `loadedSkills.owner` holds at most 8 names; more: stop and report, the coordinator splits the card. A reviewer loads the owner set, classifies independently and adds at most 4.
- Installed engine set: Unity only. A non-installed engine named by router is a gap: record it in `loadedSkills.gaps`, never load or invent a skill. Unity gaps: VFX Graph has no owner; 2D movement = unity-physics + unity-csharp-scripting; 3D essentials add unity-navmesh; engine save = save-systems + project IO evidence; Unity UI = game-ui-ux + Unity docs.
- A concept-only card loads no engine skill.
- Vendor tools: {{VENDOR_TOOLS}}.
- Mode skills: {{MODE_DIR}}/skills/ (`review-verdict` for every review, `art-style-ladder` for 2D Art, `planning-content-ko` for Planning).
{{SKILL_LINE}}
