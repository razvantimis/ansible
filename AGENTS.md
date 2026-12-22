# AGENTS.md

Guidance for coding agents working in this repository.

## Project Overview

This is a personal macOS development environment bootstrap playbook using Ansible. It automates the complete setup of a macOS machine with development tools, applications, shell configuration, and system preferences.

## Common Commands

```bash
# Full bootstrap (installs Homebrew, Ansible, then runs playbook); profile defaults to personal
./bootstrap.sh [personal|work]

# Run playbook directly (requires Ansible installed)
ansible-playbook local.yml --ask-become-pass --ask-vault-pass            # personal
ansible-playbook local.yml -e profile=work --ask-become-pass             # work: no vault

# Run specific tags only
ansible-playbook local.yml --tags "apps" --ask-become-pass --ask-vault-pass
ansible-playbook local.yml --tags "ssh,git,terminal" --ask-become-pass --ask-vault-pass
```

Available tags: `ssh`, `git`, `runtimes`, `terminal`, `macos`, `apps`, `claude`, `window-manager`, `dotfiles`, `check`

`check` runs last in a full run and can be run alone (`--tags check`) to verify dotfile links, AeroSpace and the terminal stack after a reboot.

## Architecture

**Entry Point**: `local.yml` - Main playbook targeting localhost, includes all task files with tags

**Task Modules** (`tasks/`):
- Each task file handles one aspect of setup (SSH, Git, runtimes via mise, terminal, macOS defaults, apps, window manager, dotfiles)
- Tasks use tags for selective execution
- Most tasks use `become: true` for privilege escalation
- Homebrew tasks run as current user (no `become_user`) since Homebrew is designed to run without sudo

**Variables** (`vars/`):
- `common.yml` - Shared config (username, dotfiles path, SSH key destination)
- `profiles/<profile>.yml` - Per-machine config: git identity, `source_key` (vaulted key, personal only), `profile_cask_packages`. Selected with `-e profile=...`, default `personal`
- `apps-config.yml` - Lists of Homebrew packages, casks, npm packages, VSCode extensions
- `osx-config.yml` - macOS system defaults (100+ preferences)

**Claude accounts** (`tasks/claude-accounts.yml`, `scripts/claude-as.ts`): `claude_profiles` in the profile vars lists Claude Code accounts beside the default `~/.claude` login. Each gets `~/.claude-profiles/<name>` as its `CLAUDE_CONFIG_DIR`, sharing skills, settings, sessions and memory with `~/.claude` through symlinks. `claude-as <name> ...` runs claude as that account. Login is manual and once per machine: `claude-as <name> auth login`.

**Key Patterns**:
- Uses `include_tasks` with tag inheritance
- Dotfiles managed via GNU stow (cloned to `~/.dotfiles`)
- Window manager (yabai) requires SIP modification on M1 Macs (see README)

**Secrets**: Uses Ansible Vault for sensitive data in `secrets/` directory. Only the `personal` profile reads it; the `work` profile must never be run with the vault password.
