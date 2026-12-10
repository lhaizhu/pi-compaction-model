/**
 * `/compact-model` — configure which model produces summaries.
 *
 *   /compact-model                       pick the compaction model
 *   /compact-model <model>               set it directly
 *   /compact-model on | off              enable / disable
 *   /compact-model status                show effective configuration
 *   /compact-model model [<model>]       same as above, explicit
 *   /compact-model branch [<model>|same|off|on]
 *   /compact-model thinking <level|default>
 *   /compact-model instructions <text|clear>
 *   /compact-model notify on|off
 *   /compact-model statusbar on|off
 *   /compact-model config                print the config file contents
 *   /compact-model reset                 restore defaults
 *
 * Write commands accept a trailing `-p` / `--project` to edit `.pi/compaction-model.json`
 * instead of the user-level file.
 */

import { readFileSync } from "node:fs";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	configPath,
	describeConfig,
	loadConfig,
	resetConfig,
	saveConfig,
	THINKING_LEVELS,
	type Config,
	type Scope,
	type ThinkingLevelName,
} from "./config.js";
import { listModels, modelKey, resolveModel, type ModelLookupContext } from "./models.js";

const STATUS_ID = "compaction-model";
const OFF_LABEL = "（关闭：用当前对话模型）";
const SAME_LABEL = "（跟随压缩模型）";
const HELP = [
	"用法：/compact-model [子命令] [参数] [-p]",
	"  （无参数）            选择压缩模型",
	"  <模型>               直接指定，如 auto/deepseek-v4.1-flash",
	"  on | off             启用 / 关闭独立压缩模型",
	"  branch [模型|same|off] 分支摘要模型（/tree 时使用）",
	"  thinking <级别>      摘要请求的思考级别：off/minimal/low/medium/high/xhigh/max/default",
	"  instructions <文本|clear>  附加到摘要 prompt 的关注点",
	"  notify on|off        摘要完成后提示模型与成本",
	"  statusbar on|off     在底栏显示当前压缩模型",
	"  status               查看当前配置",
	"  config               查看配置文件内容",
	"  reset                恢复默认",
	"  -p, --project        写入项目级 .pi/compaction-model.json",
].join("\n");

let cachedModelKeys: string[] = [];

/** Keep argument completions useful: refresh the model list from the current session. */
export function primeModelCache(ctx: ModelLookupContext): void {
	cachedModelKeys = listModels(ctx).map(modelKey);
}

export function applyStatus(ctx: ExtensionContext): void {
	const config = loadConfig(ctx.cwd);
	if (config.status) {
		const text = config.compaction.enabled ? `压缩: ${config.compaction.model}` : "压缩: 内置";
		ctx.ui.setStatus(STATUS_ID, text);
	} else {
		ctx.ui.setStatus(STATUS_ID, undefined);
	}
}

interface Parsed {
	command: string;
	rest: string;
	scope: Scope;
}

function parseArgs(args: string): Parsed {
	const tokens = args.trim().split(/\s+/).filter(Boolean);
	let scope: Scope = "user";
	if (tokens.length > 0 && ["-p", "--project"].includes(tokens[tokens.length - 1])) {
		scope = "project";
		tokens.pop();
	}
	const command = (tokens.shift() ?? "").toLowerCase();
	return { command, rest: tokens.join(" ").trim(), scope };
}

function splitWords(value: string): { head: string; tail: string } {
	const index = value.indexOf(" ");
	if (index < 0) return { head: value, tail: "" };
	return { head: value.slice(0, index), tail: value.slice(index + 1).trim() };
}

function notifyConfig(ctx: ExtensionCommandContext, config: Config): void {
	ctx.ui.notify(describeConfig(config, ctx.cwd), "info");
}

function withOffMarker(keys: string[], current: string | null): string[] {
	return keys.map((key) => (key === current ? `● ${key}` : `  ${key}`));
}

async function pickModel(
	ctx: ExtensionCommandContext,
	title: string,
	current: string | null,
	options: { offLabel?: string; sameLabel?: string } = {},
): Promise<{ kind: "off" | "same" | "model"; value: string } | undefined> {
	const items: string[] = [];
	if (options.offLabel) items.push(options.offLabel);
	if (options.sameLabel) items.push(options.sameLabel);
	items.push(...withOffMarker(cachedModelKeys, current));

	const choice = await ctx.ui.select(title, items);
	if (!choice) return undefined;
	if (choice === options.offLabel) return { kind: "off", value: "off" };
	if (choice === options.sameLabel) return { kind: "same", value: "same" };
	return { kind: "model", value: choice.replace(/^● /, "").trim() };
}

function setCompactionModel(ctx: ExtensionCommandContext, scope: Scope, ref: string): void {
	const model = resolveModel(ctx as unknown as ModelLookupContext, ref);
	if (!model) {
		ctx.ui.notify(`找不到模型 ${ref}（可写 id 或 provider/id）`, "error");
		return;
	}
	saveConfig(scope, ctx.cwd, { compaction: { enabled: true, model: modelKey(model) } });
	ctx.ui.notify(`压缩模型 → ${modelKey(model)}${scope === "project" ? "（项目级）" : ""}`, "info");
	applyStatus(ctx);
}

export function registerCompactModelCommand(pi: ExtensionAPI): void {
	pi.registerCommand("compact-model", {
		description: "选择压缩摘要使用的模型（独立于对话模型）",
		getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
			const items: AutocompleteItem[] = [
				{ value: "status", label: "status — 查看配置" },
				{ value: "on", label: "on — 启用" },
				{ value: "off", label: "off — 关闭" },
				{ value: "branch", label: "branch — 分支摘要模型" },
				{ value: "thinking", label: "thinking — 思考级别" },
				{ value: "instructions", label: "instructions — 附加关注点" },
				{ value: "notify", label: "notify — 完成提示" },
				{ value: "statusbar", label: "statusbar — 底栏状态" },
				{ value: "config", label: "config — 查看配置文件" },
				{ value: "reset", label: "reset — 恢复默认" },
				{ value: "help", label: "help — 用法" },
			];
			for (const key of cachedModelKeys) items.push({ value: key, label: key });
			const filtered = items.filter((item) => item.value.startsWith(prefix));
			return filtered.length > 0 ? filtered : null;
		},
		handler: async (args, ctx) => {
			primeModelCache(ctx as unknown as ModelLookupContext);
			const { command, rest, scope } = parseArgs(args ?? "");
			const config = loadConfig(ctx.cwd);
			const current = config.compaction.enabled ? config.compaction.model : null;

			// Bare model reference: `/compact-model auto/deepseek-v4.1-flash`
			if (command && ![
				"status", "show", "help", "?", "on", "off", "reset", "config",
				"model", "branch", "thinking", "instructions", "notify", "statusbar",
			].includes(command)) {
				setCompactionModel(ctx, scope, [command, rest].filter(Boolean).join(" "));
				return;
			}

			switch (command) {
				case "status":
				case "show":
					notifyConfig(ctx, config);
					return;
				case "help":
				case "?":
					ctx.ui.notify(HELP, "info");
					return;
				case "config": {
					const path = configPath(scope, ctx.cwd);
					let body: string;
					try {
						body = readFileSync(path, "utf8").trim();
					} catch {
						body = "（文件不存在，使用默认配置）";
					}
					ctx.ui.notify(`${path}\n${body}`, "info");
					return;
				}
				case "on":
					saveConfig(scope, ctx.cwd, { compaction: { enabled: true } });
					ctx.ui.notify(`压缩模型已启用：${config.compaction.model}`, "info");
					applyStatus(ctx);
					return;
				case "off":
					saveConfig(scope, ctx.cwd, { compaction: { enabled: false } });
					ctx.ui.notify("压缩模型已关闭，压缩使用当前对话模型", "info");
					applyStatus(ctx);
					return;
				case "reset": {
					const path = resetConfig(scope, ctx.cwd);
					ctx.ui.notify(`已删除 ${path}，恢复默认（压缩模型 ${loadConfig(ctx.cwd).compaction.model}）`, "info");
					applyStatus(ctx);
					return;
				}
				case "notify": {
					const value = rest.toLowerCase();
					if (!["on", "off"].includes(value)) {
						ctx.ui.notify("用法：/compact-model notify on|off", "warning");
						return;
					}
					saveConfig(scope, ctx.cwd, {
						compaction: { notify: value === "on" },
						branchSummary: { notify: value === "on" },
					});
					ctx.ui.notify(`完成提示已${value === "on" ? "开启" : "关闭"}`, "info");
					return;
				}
				case "statusbar": {
					const value = rest.toLowerCase();
					if (!["on", "off"].includes(value)) {
						ctx.ui.notify("用法：/compact-model statusbar on|off", "warning");
						return;
					}
					saveConfig(scope, ctx.cwd, { status: value === "on" });
					applyStatus(ctx);
					ctx.ui.notify(`底栏状态已${value === "on" ? "开启" : "关闭"}`, "info");
					return;
				}
				case "thinking": {
					const value = rest.toLowerCase();
					if (!value) {
						ctx.ui.notify(`当前思考级别：${config.compaction.thinkingLevel ?? "默认"}`, "info");
						return;
					}
					if (["default", "none", "null"].includes(value)) {
						saveConfig(scope, ctx.cwd, { compaction: { thinkingLevel: null } });
						ctx.ui.notify("思考级别已恢复默认", "info");
						return;
					}
					if (!THINKING_LEVELS.includes(value as ThinkingLevelName)) {
						ctx.ui.notify(`思考级别只能是：${THINKING_LEVELS.join(" / ")}`, "error");
						return;
					}
					saveConfig(scope, ctx.cwd, { compaction: { thinkingLevel: value as ThinkingLevelName } });
					ctx.ui.notify(`压缩思考级别 → ${value}`, "info");
					return;
				}
				case "instructions": {
					if (!rest) {
						ctx.ui.notify(`当前附加指令：${config.compaction.instructions ?? "无"}`, "info");
						return;
					}
					const cleared = ["clear", "-", "none"].includes(rest.toLowerCase());
					saveConfig(scope, ctx.cwd, { compaction: { instructions: cleared ? null : rest } });
					ctx.ui.notify(cleared ? "附加指令已清除" : `附加指令 → ${rest}`, "info");
					return;
				}
				case "branch": {
					const { head, tail } = splitWords(rest);
					const value = head.toLowerCase();
					if (!head) {
						const picked = await pickModel(ctx, `分支摘要模型（当前：${
							!config.branchSummary.enabled
								? "关闭"
								: config.branchSummary.model === "same"
									? `跟随压缩模型 ${config.compaction.model}`
									: config.branchSummary.model
						}）`, config.branchSummary.model === "same" ? null : config.branchSummary.model, {
							offLabel: OFF_LABEL,
							sameLabel: SAME_LABEL,
						});
						if (!picked) return;
						if (picked.kind === "off") {
							saveConfig(scope, ctx.cwd, { branchSummary: { enabled: false } });
							ctx.ui.notify("分支摘要已改回内置（用当前对话模型）", "info");
							return;
						}
						if (picked.kind === "same") {
							saveConfig(scope, ctx.cwd, { branchSummary: { enabled: true, model: "same" } });
							ctx.ui.notify("分支摘要跟随压缩模型", "info");
							return;
						}
						const model = resolveModel(ctx as unknown as ModelLookupContext, picked.value);
						if (!model) {
							ctx.ui.notify(`找不到模型 ${picked.value}`, "error");
							return;
						}
						saveConfig(scope, ctx.cwd, { branchSummary: { enabled: true, model: modelKey(model) } });
						ctx.ui.notify(`分支摘要模型 → ${modelKey(model)}`, "info");
						return;
					}
					if (["off", "none", "main", "builtin"].includes(value)) {
						saveConfig(scope, ctx.cwd, { branchSummary: { enabled: false } });
						ctx.ui.notify("分支摘要已改回内置（用当前对话模型）", "info");
						return;
					}
					if (value === "on") {
						saveConfig(scope, ctx.cwd, { branchSummary: { enabled: true } });
						ctx.ui.notify("分支摘要已启用", "info");
						return;
					}
					if (value === "same") {
						saveConfig(scope, ctx.cwd, { branchSummary: { enabled: true, model: "same" } });
						ctx.ui.notify("分支摘要跟随压缩模型", "info");
						return;
					}
					const ref = [head, tail].filter(Boolean).join(" ");
					const model = resolveModel(ctx as unknown as ModelLookupContext, ref);
					if (!model) {
						ctx.ui.notify(`找不到模型 ${ref}`, "error");
						return;
					}
					saveConfig(scope, ctx.cwd, { branchSummary: { enabled: true, model: modelKey(model) } });
					ctx.ui.notify(`分支摘要模型 → ${modelKey(model)}`, "info");
					return;
				}
				case "model": {
					if (rest) {
						setCompactionModel(ctx, scope, rest);
						return;
					}
					// fall through to the picker
					break;
				}
				case "":
					break;
				default:
					ctx.ui.notify(HELP, "info");
					return;
			}

			const picked = await pickModel(ctx, `压缩模型（当前：${current ?? "关闭"}）`, current, { offLabel: OFF_LABEL });
			if (!picked) return;
			if (picked.kind === "off") {
				saveConfig(scope, ctx.cwd, { compaction: { enabled: false } });
				ctx.ui.notify("压缩模型已关闭，压缩使用当前对话模型", "info");
				applyStatus(ctx);
				return;
			}
			setCompactionModel(ctx, scope, picked.value);
		},
	});
}
