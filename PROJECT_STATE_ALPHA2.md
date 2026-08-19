# Project State — alpha.2

```yaml
base_commit: 4b3ad71
version_target: 1.1.0-alpha.2
current_gate: gate2-selection-complete
production_3080_untouched: true
real_vault_connected: false
branch: feature/header-selection-stability-alpha2
isolation:
  dsh_home: "$HOME/.dsh-obsidian-dev"
  profile: obsidian-dev
  port: 3180
  vault: fixtures/vault-editor
recovery_patch: recovery/pre-alpha2.patch
```

## Execution notes

- The pre-alpha2 worktree contained an intentional fixture edit in `fixtures/vault-editor/Markdown Gallery.md`; it is preserved in `recovery/pre-alpha2.patch` and remains untouched.
- Production `127.0.0.1:3080` is not modified, stopped, or restarted.
- No real Vault is connected; all browser validation must use the isolated fixture Vault.
- Header evidence: `recovery/alpha2/gate1-header/geometry.json`.
- Selection evidence: `recovery/alpha2/final-selection/selection.json` plus scenario screenshots; native selection, DOM identity, jitter, ask/rewrite, Esc, and external dismissal checks passed.
- Required commits: header `1778287`; selection commit `fix(selection): preserve native reading selection and stable toolbar anchoring` is created.
