/**
 * Summarization using Pi's own compaction helpers, so the prompt, the structured
 * format, validation, retry behavior, and file-operation tracking stay identical
 * to the built-in implementation. Only the model differs.
 */

import type { Api, Model, Usage } from "@earendil-works/pi-ai";
import { uuidv7 } from "@earendil-works/pi-ai";
import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
	SessionBeforeTreeEvent,
	SessionBeforeTreeResult,
} from "@earendil-works/pi-coding-agent";
import {
	generateBranchSummary,
	generateSummaryWithUsage,
} from "@earendil-works/pi-coding-agent";
import type { Config, ThinkingLevelName } from "./config.js";
import { formatTokens, modelKey, resolveModel, type AnyModel, type ModelLookupContext } from "./models.js";

type ResolvedAuth = { apiKey?: string; headers?: Record<string, string>; env?: Record<string, string> };

/**
 * Pi's `compact()` appends these lists to the summary and stores them in
 * `details`. `computeFileLists` / `formatFileOperations` are declared in Pi's
 * type surface but not exported at runtime, so the same semantics live here.
 */
function fileLists(fileOps: { read: Set<string>; written: Set<string>; edited: Set<string> }): {
	readFiles: string[];
	modifiedFiles: string[];
} {
	const modified = new Set([...fileOps.edited, ...fileOps.written]);
	return {
		readFiles: [...fileOps.read].filter((file) => !modified.has(file)).sort(),
		modifiedFiles: [...modified].sort(),
	};
}

function formatFileOperations(readFiles: string[], modifiedFiles: string[]): string {
	const sections: string[] = [];
	if (readFiles.length > 0) sections.push(`<read-files>\n${readFiles.join("\n")}\n</read-files>`);
	if (modifiedFiles.length > 0) sections.push(`<modified-files>\n${modifiedFiles.join("\n")}\n</modified-files>`);
	return sections.length === 0 ? "" : `\n\n${sections.join("\n\n")}`;
}

function thinkingLevel(config: Config, model: AnyModel): ThinkingLevelName | undefined {
	if (!model.reasoning) return undefined;
	return config.compaction.thinkingLevel ?? undefined;
}

async function resolveAuth(
	ctx: ExtensionContext,
	model: AnyModel,
): Promise<ResolvedAuth | undefined> {
	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model as Model<never>);
	if (!auth.ok) {
		ctx.ui.notify(`压缩模型 ${modelKey(model)} 缺少凭证：${auth.error}`, "warning");
		return undefined;
	}
	return { apiKey: auth.apiKey, headers: auth.headers, env: auth.env };
}

function usageLine(usage: Usage | undefined): string {
	if (!usage) return "";
	const total = usage.totalTokens ?? usage.input + usage.output;
	const cost = usage.cost?.total;
	const parts = [`${formatTokens(total)} tokens`];
	if (typeof cost === "number" && cost > 0) parts.push(`$${cost.toFixed(4)}`);
	return parts.join(" · ");
}

function reportUsage(ctx: ExtensionContext, label: string, model: AnyModel, usage: Usage | undefined): void {
	const detail = usageLine(usage);
	ctx.ui.notify(`${label}：${modelKey(model)}${detail ? `（${detail}）` : ""}`, "info");
}

/** `"same"` branch-summary model reuses the compaction model. */
function branchModelRef(config: Config): string {
	return config.branchSummary.model === "same" ? config.compaction.model : config.branchSummary.model;
}

export async function runCompaction(
	event: SessionBeforeCompactEvent,
	ctx: ExtensionContext,
	config: Config,
): Promise<SessionBeforeCompactResult | undefined> {
	const { preparation, customInstructions, signal } = event;
	const model = resolveModel(ctx as unknown as ModelLookupContext, config.compaction.model);
	if (!model) {
		ctx.ui.notify(`压缩模型 ${config.compaction.model} 不可用，回退到内置压缩`, "warning");
		return undefined;
	}

	const messages = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
	if (messages.length === 0) return undefined;

	const auth = await resolveAuth(ctx, model);
	if (!auth) return undefined;

	// `/compact <instructions>` wins over the configured focus for that run.
	const instructions = customInstructions ?? config.compaction.instructions ?? undefined;

	try {
		const { text, usage } = await generateSummaryWithUsage(
			messages,
			model as Model<never>,
			preparation.settings?.reserveTokens,
			auth.apiKey,
			auth.headers,
			signal,
			instructions,
			preparation.previousSummary,
			thinkingLevel(config, model),
			undefined,
			auth.env,
			undefined,
			undefined,
			uuidv7(),
		);

		const { readFiles, modifiedFiles } = fileLists(preparation.fileOps);
		const summary = text + formatFileOperations(readFiles, modifiedFiles);

		if (config.compaction.notify) reportUsage(ctx, "压缩完成", model, usage);

		return {
			compaction: {
				summary,
				firstKeptEntryId: preparation.firstKeptEntryId,
				tokensBefore: preparation.tokensBefore,
				usage,
				details: { readFiles, modifiedFiles },
			},
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (!signal.aborted) {
			ctx.ui.notify(`${modelKey(model)} 压缩失败：${message}，回退到内置压缩`, "warning");
		}
		return undefined;
	}
}

export async function runBranchSummary(
	event: SessionBeforeTreeEvent,
	ctx: ExtensionContext,
	config: Config,
): Promise<SessionBeforeTreeResult | undefined> {
	const { preparation, signal } = event;
	// Pi only keeps the summary when the user asked for one during tree navigation.
	if (!preparation.userWantsSummary) return undefined;
	if (preparation.entriesToSummarize.length === 0) return undefined;

	const ref = branchModelRef(config);
	const model = resolveModel(ctx as unknown as ModelLookupContext, ref);
	if (!model) {
		ctx.ui.notify(`分支摘要模型 ${ref} 不可用，回退到内置摘要`, "warning");
		return undefined;
	}

	const auth = await resolveAuth(ctx, model);
	if (!auth) return undefined;

	try {
		const result = await generateBranchSummary(preparation.entriesToSummarize, {
			model: model as Model<Api>,
			apiKey: auth.apiKey,
			headers: auth.headers,
			env: auth.env,
			signal,
			thinkingLevel: thinkingLevel(config, model),
			customInstructions: preparation.customInstructions,
			replaceInstructions: preparation.replaceInstructions,
		});

		if (result.aborted) return undefined;
		if (result.error) {
			if (!signal.aborted) {
				ctx.ui.notify(`${modelKey(model)} 分支摘要失败：${result.error}，回退到内置摘要`, "warning");
			}
			return undefined;
		}
		if (!result.summary) return undefined;

		if (config.branchSummary.notify) reportUsage(ctx, "分支摘要完成", model, result.usage);

		return {
			summary: {
				summary: result.summary,
				usage: result.usage,
				details: { readFiles: result.readFiles ?? [], modifiedFiles: result.modifiedFiles ?? [] },
			},
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (!signal.aborted) {
			ctx.ui.notify(`${modelKey(model)} 分支摘要异常：${message}，回退到内置摘要`, "warning");
		}
		return undefined;
	}
}
