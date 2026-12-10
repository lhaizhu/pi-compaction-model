# pi-compaction-model

Run Pi's context compaction and branch summaries on a **dedicated model**, no matter which model the conversation uses.

Pi's built-in compaction summarizes with the model that answered the conversation. That is wasteful when the conversation runs on an expensive or long-context model, and it cannot be tuned per model. This extension sends every summary request — `/compact`, automatic threshold compaction, context-overflow recovery, and `/tree` branch summaries — to the model you choose.

Everything else is unchanged: prompts, the structured summary format, validation, retry handling, file-operation tracking, and fallbacks all come from Pi's own `generateSummaryWithUsage()` and `generateBranchSummary()`. Only the model differs.

Default: `magpie/auto/deepseek-v4.1-flash`.

## Install

```bash
# from a local checkout
pi install ./pi-compaction-model

# from git
pi install git:github.com/<you>/pi-compaction-model

# from npm (if published)
pi install npm:pi-compaction-model

# try it for one run, without touching settings.json
pi -e ./pi-compaction-model
```

Then restart Pi, or run `/reload`. `pi list` shows the installed package.

To remove it: `pi remove pi-compaction-model` (or `pi remove ./pi-compaction-model` for a local path).

## Use

```
/compact-model                              # model picker (like /model)
/compact-model auto/deepseek-v4.1-flash     # set directly
/compact-model off                          # back to Pi's built-in compaction
/compact-model status                       # effective configuration
/compact-model branch                       # picker for /tree branch summaries
/compact-model branch same                  # follow the compaction model (default)
/compact-model branch off                   # built-in branch summaries
/compact-model thinking low                 # thinking level for summary requests
/compact-model instructions 关注 API 变更     # extra focus appended to the prompt
/compact-model notify off                   # hide the "summary done" notification
/compact-model statusbar on                 # show the active model in the footer
/compact-model config                       # print the config file
/compact-model reset                        # delete the config file
```

Add `-p` (or `--project`) to any write command to store the change in `.pi/compaction-model.json` for the current project instead of the user-level file.

## Configuration file

`<agent-dir>/compaction-model.json` (default `~/.pi/agent/compaction-model.json`), optionally overridden per project by `<cwd>/.pi/compaction-model.json`:

```json
{
  "compaction": {
    "enabled": true,
    "model": "magpie/auto/deepseek-v4.1-flash",
    "thinkingLevel": null,
    "instructions": null,
    "notify": true
  },
  "branchSummary": {
    "enabled": true,
    "model": "same",
    "notify": true
  },
  "status": false
}
```

| Key | Default | Meaning |
|---|---|---|
| `compaction.enabled` | `true` | `false` uses Pi's built-in compaction |
| `compaction.model` | `magpie/auto/deepseek-v4.1-flash` | `provider/modelId` or a bare id |
| `compaction.thinkingLevel` | `null` | `null` = provider default; otherwise `off`…`max` |
| `compaction.instructions` | `null` | Extra focus appended to the summary prompt |
| `compaction.notify` | `true` | Notify with model, tokens, and cost after each summary |
| `branchSummary.enabled` | `true` | `false` uses built-in branch summaries |
| `branchSummary.model` | `"same"` | `"same"`, a model ref, or disable with `enabled: false` |
| `branchSummary.notify` | `true` | Notify after each branch summary |
| `status` | `false` | Show the active compaction model in the footer |

Precedence, lowest to highest: built-in defaults → user file → project file → environment variables.

| Environment variable | Effect |
|---|---|
| `PI_COMPACTION_MODEL` | Overrides `compaction.model` (`off` disables) |
| `PI_COMPACTION_PROVIDER` | Provider used when `PI_COMPACTION_MODEL` has no slash |
| `PI_COMPACTION_DISABLE=1` | Disables both compaction and branch summaries |

## Behavior notes

- A summary failure (provider error, empty summary, output-limit hit, unexpected tool call) falls back to Pi's built-in summary with a warning; the turn never hangs.
- `/compact <instructions>` for a single run takes precedence over `compaction.instructions`.
- The compaction entry records `usage` and `details.readFiles` / `details.modifiedFiles`, so `/session` costs and file tracking keep working.
- `auto/...` model ids are routing groups; if you need a hard pin, name a physical model such as `magpie/workbuddy-ai/deepseek-v4.1-flash`.
- Related Pi settings this extension does not touch: `compaction.enabled`, `compaction.reserveTokens`, `compaction.keepRecentTokens`, `compaction.modelOverrides`, `branchSummary.reserveTokens`, `branchSummary.skipPrompt`, and `notices.compactionCosts` (shows compaction cost in the transcript).

## 中文速览

- 作用：压缩摘要和 `/tree` 分支摘要固定用指定模型，与对话模型无关。
- 安装：`pi install ./pi-compaction-model`，然后 `/reload`。
- 设置：`/compact-model`（选择器）、`/compact-model status`、`/compact-model off`。
- 配置：`~/.pi/agent/compaction-model.json`，可用 `<cwd>/.pi/compaction-model.json` 按项目覆盖。
- 失败会自动回退到 Pi 内置压缩，不会卡住对话。

## License

MIT
