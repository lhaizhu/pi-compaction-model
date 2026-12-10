# Changelog

## [1.0.0] - 2026-12-10

- Initial release.
- Run context compaction (`/compact`, threshold, overflow recovery) on a dedicated model.
- Run `/tree` branch summaries on the same model or a separate one.
- `/compact-model` command with picker, `on`/`off`, `status`, `branch`, `thinking`, `instructions`, `notify`, `statusbar`, `config`, and `reset`.
- User-level and project-level config files, plus environment overrides.
- Fall back to Pi's built-in summarization on any failure.
