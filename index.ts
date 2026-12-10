/**
 * pi-compaction-model
 *
 * Runs context compaction (`/compact`, auto compaction, overflow recovery) and
 * branch summaries (`/tree` navigation) on a dedicated model instead of the
 * conversation model. Configure it with `/compact-model`.
 *
 * Everything else — prompts, structured summary format, validation, retry
 * behavior, file-operation tracking, fallbacks — comes from Pi itself, so the
 * only difference from the built-in behavior is which model answers.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { applyStatus, primeModelCache, registerCompactModelCommand } from "./src/command.js";
import { loadConfig } from "./src/config.js";
import type { ModelLookupContext } from "./src/models.js";
import { runBranchSummary, runCompaction } from "./src/summarize.js";

export default function piCompactionModel(pi: ExtensionAPI): void {
	registerCompactModelCommand(pi);

	pi.on("session_start", async (_event, ctx) => {
		primeModelCache(ctx as unknown as ModelLookupContext);
		applyStatus(ctx);
	});

	pi.on("session_before_compact", async (event, ctx) => {
		const config = loadConfig(ctx.cwd);
		if (!config.compaction.enabled) return undefined;
		return runCompaction(event, ctx, config);
	});

	pi.on("session_before_tree", async (event, ctx) => {
		const config = loadConfig(ctx.cwd);
		if (!config.branchSummary.enabled) return undefined;
		return runBranchSummary(event, ctx, config);
	});
}
