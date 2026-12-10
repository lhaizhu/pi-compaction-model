/**
 * Model lookup helpers shared by the command and the summary hooks.
 */

import type { Api, Model } from "@earendil-works/pi-ai";

export type AnyModel = Model<Api>;

export interface ModelLookupContext {
	scopedModels: ReadonlyArray<{ model: AnyModel }>;
	modelRegistry: {
		find: (provider: string, modelId: string) => AnyModel | undefined;
		getAvailable: () => AnyModel[];
	};
}

export function modelKey(model: AnyModel): string {
	return `${model.provider}/${model.id}`;
}

/**
 * Resolve `"provider/modelId"`, `"modelId"`, or a bare suffix into a model.
 * Model ids may contain slashes (`auto/deepseek-v4.1-flash`), so an exact key
 * match is tried before splitting on the first slash.
 */
export function resolveModel(ctx: ModelLookupContext, ref: string): AnyModel | undefined {
	const wanted = ref.trim();
	if (!wanted) return undefined;

	const available = ctx.modelRegistry.getAvailable();
	const exact = available.find((model) => modelKey(model) === wanted || model.id === wanted);
	if (exact) return exact;

	const slash = wanted.indexOf("/");
	if (slash > 0) {
		const provider = wanted.slice(0, slash);
		const id = wanted.slice(slash + 1);
		const found = ctx.modelRegistry.find(provider, id);
		if (found) return found;
	}

	// Unique suffix match, e.g. "deepseek-v4.1-flash" for "magpie/auto/deepseek-v4.1-flash".
	const suffix = available.filter((model) => model.id.endsWith(`/${wanted}`) || model.id === wanted);
	return suffix.length === 1 ? suffix[0] : undefined;
}

/**
 * Models offered in pickers: the session's scoped models when configured,
 * otherwise every model with working credentials. De-duplicated by key.
 */
export function listModels(ctx: ModelLookupContext): AnyModel[] {
	const scoped = ctx.scopedModels.map((entry) => entry.model);
	const source = scoped.length > 0 ? scoped : ctx.modelRegistry.getAvailable();
	const seen = new Set<string>();
	const out: AnyModel[] = [];
	for (const model of source) {
		const key = modelKey(model);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(model);
	}
	return out;
}

/** `"1.2k"` style token counts for notifications. */
export function formatTokens(tokens: number): string {
	if (!Number.isFinite(tokens) || tokens <= 0) return "0";
	if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`;
	return String(Math.round(tokens));
}
