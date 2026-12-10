/**
 * Configuration for pi-compaction-model.
 *
 * Precedence (later wins):
 *   built-in defaults  <  <agent-dir>/compaction-model.json
 *                      <  <cwd>/.pi/compaction-model.json
 *                      <  PI_COMPACTION_PROVIDER / PI_COMPACTION_MODEL / PI_COMPACTION_DISABLE
 *
 * Unknown keys in the config files are preserved on write, so hand-written comments
 * are lost but hand-written extra keys survive a `/compact-model` change.
 */

import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const CONFIG_FILENAME = "compaction-model.json";
export const DEFAULT_COMPACTION_MODEL = "magpie/auto/deepseek-v4.1-flash";

export type Scope = "user" | "project";
/** `"provider/modelId"` or a bare model id. */
export type ModelRef = string;
export type ThinkingLevelName = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface CompactionConfig {
	/** false falls back to Pi's built-in compaction (conversation model). */
	enabled: boolean;
	model: ModelRef;
	/** Thinking level for the summary request. null = provider default. */
	thinkingLevel: ThinkingLevelName | null;
	/** Extra focus appended to the summary prompt, like `/compact <instructions>`. */
	instructions: string | null;
	/** Show a notification after each summary with model, tokens, and cost. */
	notify: boolean;
}

export interface BranchSummaryConfig {
	/** false falls back to Pi's built-in branch summarization. */
	enabled: boolean;
	/** "same" reuses the compaction model. */
	model: "same" | ModelRef;
	notify: boolean;
}

export interface Config {
	compaction: CompactionConfig;
	branchSummary: BranchSummaryConfig;
	/** Show the active compaction model in the footer. */
	status: boolean;
}

export const DEFAULT_CONFIG: Config = {
	compaction: {
		enabled: true,
		model: DEFAULT_COMPACTION_MODEL,
		thinkingLevel: null,
		instructions: null,
		notify: true,
	},
	branchSummary: { enabled: true, model: "same", notify: true },
	status: false,
};

export const THINKING_LEVELS: ThinkingLevelName[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
export const OFF_VALUES = ["off", "none", "main", "builtin", "default", "false", "0"];

export function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
}

export function configPath(scope: Scope, cwd: string): string {
	return scope === "user" ? join(agentDir(), CONFIG_FILENAME) : join(cwd, ".pi", CONFIG_FILENAME);
}

type Json = Record<string, unknown>;

function isPlainObject(value: unknown): value is Json {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): Json | undefined {
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		return isPlainObject(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function deepMerge(base: Json, patch: Json): Json {
	const out: Json = { ...base };
	for (const [key, value] of Object.entries(patch)) {
		const current = out[key];
		out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
	}
	return out;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function asModelRef(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed ? trimmed : undefined;
}

function sanitize(raw: Json): Config {
	const compaction = isPlainObject(raw.compaction) ? raw.compaction : {};
	const branch = isPlainObject(raw.branchSummary) ? raw.branchSummary : {};
	const model = asModelRef(compaction.model);
	const thinking = typeof compaction.thinkingLevel === "string" && THINKING_LEVELS.includes(compaction.thinkingLevel as ThinkingLevelName)
		? (compaction.thinkingLevel as ThinkingLevelName)
		: null;
	const branchModel = asModelRef(branch.model);
	return {
		compaction: {
			enabled: asBoolean(compaction.enabled, DEFAULT_CONFIG.compaction.enabled),
			model: model ?? DEFAULT_CONFIG.compaction.model,
			thinkingLevel: thinking,
			instructions: asModelRef(compaction.instructions) ?? null,
			notify: asBoolean(compaction.notify, DEFAULT_CONFIG.compaction.notify),
		},
		branchSummary: {
			enabled: asBoolean(branch.enabled, DEFAULT_CONFIG.branchSummary.enabled),
			model: branchModel && branchModel !== "same" ? branchModel : "same",
			notify: asBoolean(branch.notify, DEFAULT_CONFIG.branchSummary.notify),
		},
		status: asBoolean(raw.status, DEFAULT_CONFIG.status),
	};
}

function applyEnvOverrides(config: Config): Config {
	if (process.env.PI_COMPACTION_DISABLE === "1") {
		config.compaction.enabled = false;
		config.branchSummary.enabled = false;
	}
	const model = asModelRef(process.env.PI_COMPACTION_MODEL);
	if (!model) return config;
	if (OFF_VALUES.includes(model.toLowerCase())) {
		config.compaction.enabled = false;
		return config;
	}
	const provider = asModelRef(process.env.PI_COMPACTION_PROVIDER);
	config.compaction.model = provider && !model.includes("/") ? `${provider}/${model}` : model;
	return config;
}

// mtime cache: the hook runs on every compaction, the command on every keystroke-ish use.
const cache = new Map<string, { mtimeMs: number; size: number; value: Json | undefined }>();

function readJsonCached(path: string): Json | undefined {
	let stat: { mtimeMs: number; size: number };
	try {
		stat = statSync(path);
	} catch {
		cache.delete(path);
		return undefined;
	}
	const hit = cache.get(path);
	if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.value;
	const value = readJson(path);
	cache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, value });
	return value;
}

/** Effective configuration for `cwd`, including project overrides and environment. */
export function loadConfig(cwd: string): Config {
	let merged: Json = { ...DEFAULT_CONFIG };
	for (const scope of ["user", "project"] as const) {
		const raw = readJsonCached(configPath(scope, cwd));
		if (raw) merged = deepMerge(merged, raw);
	}
	return applyEnvOverrides(sanitize(merged));
}

/** Write a partial config into one scope, preserving unrelated keys. */
export function saveConfig(scope: Scope, cwd: string, patch: Json): string {
	const path = configPath(scope, cwd);
	const existing = readJson(path) ?? {};
	const next = deepMerge(existing, patch);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`);
	cache.delete(path);
	return path;
}

/** Remove one scope's config file, restoring defaults for that scope. */
export function resetConfig(scope: Scope, cwd: string): string {
	const path = configPath(scope, cwd);
	rmSync(path, { force: true });
	cache.delete(path);
	return path;
}

/** Human-readable one-screen summary used by `/compact-model status`. */
export function describeConfig(config: Config, cwd: string): string {
	const lines = [
		`压缩摘要：${config.compaction.enabled ? config.compaction.model : "关闭（用当前对话模型）"}`,
		`  思考级别：${config.compaction.thinkingLevel ?? "默认"}`,
		`  附加指令：${config.compaction.instructions ?? "无"}`,
		`  完成后提示：${config.compaction.notify ? "开" : "关"}`,
		`分支摘要：${
			!config.branchSummary.enabled
				? "关闭（用当前对话模型）"
				: config.branchSummary.model === "same"
					? `跟随压缩模型（${config.compaction.model}）`
					: config.branchSummary.model
		}`,
		`  完成后提示：${config.branchSummary.notify ? "开" : "关"}`,
		`底栏状态：${config.status ? "开" : "关"}`,
		`用户配置：${configPath("user", cwd)}`,
		`项目配置：${configPath("project", cwd)}`,
	];
	if (process.env.PI_COMPACTION_MODEL) lines.push(`环境变量：PI_COMPACTION_MODEL=${process.env.PI_COMPACTION_MODEL}（覆盖配置文件）`);
	if (process.env.PI_COMPACTION_DISABLE === "1") lines.push("环境变量：PI_COMPACTION_DISABLE=1（已禁用）");
	return lines.join("\n");
}
