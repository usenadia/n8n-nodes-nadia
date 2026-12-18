import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

export type NadiaFunctions =
	IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions | IWebhookFunctions;

/**
 * One authenticated call to the Nadia public API.
 *
 * The base URL comes from the credential, never from a constant
 * (https://app.usenadia.com/api by default, a test server in the tests).
 */
export async function nadiaApiRequest(
	this: NadiaFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body?: IDataObject,
	query?: IDataObject,
	overrides?: Partial<IHttpRequestOptions>,
	// The public API answers with a different shape per route (an array of
	// channels, a post, `{ output }`…); each caller reads what its route returns.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
	let credentials;
	try {
		credentials = await this.getCredentials('nadiaApi');
	} catch {
		// Right after the node is dropped on the canvas, n8n loads the dropdowns
		// before it has attached a credential, and its own error (« Node does not
		// have any credentials set ») reads like a crash.
		throw new NodeOperationError(this.getNode(), 'Select a Nadia credential first', {
			description: 'Pick or create a Nadia API credential at the top of the node, then reopen it.',
		});
	}
	const host = String(credentials.host || '').replace(/\/+$/, '');

	const options: IHttpRequestOptions = {
		method,
		url: `${host}/public/v1${endpoint}`,
		json: true,
		...overrides,
	};

	if (body !== undefined) {
		options.body = body;
	}

	if (query !== undefined && Object.keys(query).length) {
		options.qs = query;
	}

	let response;
	try {
		response = await this.helpers.httpRequestWithAuthentication.call(this, 'nadiaApi', options);
	} catch (error) {
		// n8n hands back the error it already wrapped, and reads the reason under
		// `message`; Nadia answers `{ msg }`, which would be lost behind « Bad
		// request - please check your parameters ».
		const wrapped = new NodeApiError(this.getNode(), error as never);
		const reason = errorMessage(
			(wrapped.context as IDataObject | undefined)?.data ??
				(error as { response?: { data?: unknown } })?.response?.data,
		);
		if (reason && !wrapped.description?.includes(reason)) {
			wrapped.description = reason;
		}
		throw wrapped;
	}

	// With `returnFullResponse` (the upload), the answer is under `body`.
	if (looksLikeHtml(overrides?.returnFullResponse ? response?.body : response)) {
		throw new NodeOperationError(this.getNode(), 'Nadia answered with a web page, not the API', {
			description: `The Host of the Nadia credential must end with /api — for example https://app.usenadia.com/api. It is ${host || 'empty'}.`,
		});
	}

	return response;
}

/**
 * A host without `/api` reaches the app, not the API: the app redirects to its
 * login page and the request « succeeds » with HTML. No route of the public API
 * answers HTML, so this is always a wrong Host.
 */
export function looksLikeHtml(response: unknown): boolean {
	return typeof response === 'string' && /^\s*<(!doctype|html)/i.test(response);
}

export interface NadiaChannel {
	id: string;
	name: string;
	identifier: string;
	picture?: string;
	disabled?: boolean;
	profile?: string;
	workspace?: { id: string; name: string };
}

export interface NadiaWorkspace {
	id: string;
	name: string;
	channels: string[];
}

/**
 * `GET /posts` refuses a call without a window, so every listing needs one.
 * Kept here rather than inline so the node and its tests agree on the default.
 */
export function defaultDateRange(days: number): { startDate: string; endDate: string } {
	const end = new Date();
	const start = new Date(end.getTime() - days * 86_400_000);
	return { startDate: start.toISOString(), endDate: end.toISOString() };
}

/**
 * Turn a comma-separated list, a JSON array or an already-parsed array into a
 * list of trimmed strings. n8n expressions produce all three.
 */
export function toStringArray(value: unknown): string[] {
	if (value === null || value === undefined || value === '') {
		return [];
	}

	if (Array.isArray(value)) {
		return value.map((item) => String(item).trim()).filter(Boolean);
	}

	const raw = String(value).trim();
	if (raw.startsWith('[')) {
		try {
			const parsed = JSON.parse(raw);
			if (Array.isArray(parsed)) {
				return parsed.map((item) => String(item).trim()).filter(Boolean);
			}
		} catch {
			// Not JSON after all — fall through to the comma split.
		}
	}

	return raw
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean);
}

/**
 * Wrap plain text in a paragraph. The composer stores HTML and the server
 * sanitizes it, so text pasted from another node arrives without markup and
 * would otherwise lose its line breaks.
 */
export function toPostHtml(content: string): string {
	const trimmed = (content ?? '').trim();
	if (!trimmed) {
		return '';
	}

	if (/^\s*<[a-z][\s\S]*>/i.test(trimmed)) {
		return trimmed;
	}

	return trimmed
		.split(/\n{2,}/)
		.map((paragraph) => `<p>${paragraph.replace(/\n/g, '<br />')}</p>`)
		.join('');
}

/**
 * A media reference accepted by `POST /posts`: MediaDto requires BOTH `id` and
 * `path`, which is why the upload operations return the whole object and not
 * just the id.
 */
export interface NadiaMedia {
	id: string;
	path: string;
	alt?: string;
	thumbnail?: string;
}

/**
 * Accept what the Upload operations return (objects), a JSON array of them, or
 * a JSON string of either. Ids alone are refused on purpose: the API validates
 * `path` too, and a post silently scheduled without its image is worse than a
 * loud error here.
 */
function parseJsonOrUndefined(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

export function parseMedia(value: unknown): NadiaMedia[] {
	if (value === null || value === undefined || value === '') {
		return [];
	}

	let raw: unknown = value;
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) {
			return [];
		}
		raw = parseJsonOrUndefined(trimmed);
		if (raw === undefined) {
			throw new Error(
				'Media must be a JSON array of objects with `id` and `path` — pass the output of an Upload operation',
			);
		}
	}

	const list = Array.isArray(raw) ? raw : [raw];

	return list.map((item) => {
		if (!item || typeof item !== 'object') {
			throw new Error(
				'Media must be objects with `id` and `path` — pass the output of an Upload operation',
			);
		}
		const media = item as Record<string, unknown>;
		if (!media.id || !media.path) {
			throw new Error(
				`Media entry is missing ${!media.id ? '`id`' : '`path`'} — pass the output of an Upload operation`,
			);
		}
		return {
			id: String(media.id),
			path: String(media.path),
			...(media.alt ? { alt: String(media.alt) } : {}),
			...(media.thumbnail ? { thumbnail: String(media.thumbnail) } : {}),
		};
	});
}

/**
 * `GET /integration-settings/:id` answers with the provider's own
 * class-validator schema, turned into JSON Schema server-side. Mapping it here
 * is what keeps the node's per-provider settings (TikTok alone requires eight)
 * in step with the backend without a release.
 */
export function jsonSchemaTypeToFieldType(
	schema: IDataObject,
): 'string' | 'number' | 'boolean' | 'array' | 'object' {
	const type = Array.isArray(schema?.type) ? schema.type[0] : schema?.type;
	switch (type) {
		case 'integer':
		case 'number':
			return 'number';
		case 'boolean':
			return 'boolean';
		case 'array':
			return 'array';
		case 'object':
			return 'object';
		default:
			return 'string';
	}
}

/**
 * How an action that waits for a yes is handled (Settings › AI agents › Agent permissions: the
 * same columns as the MCP). Such an action answers `428` and does nothing.
 *
 *   preview  the `428` comes out as the item: `needsConfirmation`, `preview`
 *            (what the action would do) and `confirmationToken`, nothing done
 *   auto     the same request is sent again at once with its token (once)
 *   token    the request carries a token from an earlier `428`
 */
export type ConfirmationMode = 'preview' | 'auto' | 'token';

/** What a `428` becomes in the output when it is not confirmed. */
export interface ConfirmationNeeded extends IDataObject {
	needsConfirmation: true;
	done: false;
	preview: IDataObject;
	confirmationToken: string;
	message: string;
}

/** A `428` that carries what a confirmation needs. */
export function isConfirmation(statusCode: number, body: unknown): boolean {
	return (
		statusCode === 428 &&
		!!body &&
		typeof body === 'object' &&
		(body as IDataObject).needsConfirmation === true
	);
}

function errorMessage(body: unknown): string | undefined {
	if (!body || typeof body !== 'object') return undefined;
	const { msg, message } = body as { msg?: unknown; message?: unknown };
	if (typeof msg === 'string') return msg;
	if (typeof message === 'string') return message;
	if (Array.isArray(message) && message.every((m) => typeof m === 'string'))
		return message.join('; ');
	return undefined;
}

/**
 * {@link nadiaApiRequest} for a route that may wait for a yes. A `428` is
 * handled as `mode` says; any other refusal throws, as usual. The confirmed
 * request is the same one plus `?confirmationToken=`.
 */
export async function nadiaConfirmableRequest(
	this: NadiaFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	options: {
		body?: IDataObject;
		query?: IDataObject;
		mode?: ConfirmationMode;
		token?: string;
		itemIndex?: number;
	} = {},
	// Same reason as nadiaApiRequest: each route answers its own shape.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
	const mode = options.mode ?? 'preview';
	const send = async (token?: string) =>
		(await nadiaApiRequest.call(
			this,
			method,
			endpoint,
			options.body,
			{ ...(options.query ?? {}), ...(token ? { confirmationToken: token } : {}) },
			{ returnFullResponse: true, ignoreHttpStatusErrors: true },
		)) as { statusCode: number; body: unknown };

	const first = mode === 'token' && options.token ? options.token : undefined;
	let response = await send(first);

	if (isConfirmation(response.statusCode, response.body) && mode === 'auto' && !first) {
		const token = (response.body as IDataObject).confirmationToken;
		if (typeof token === 'string' && token) response = await send(token);
	}

	if (isConfirmation(response.statusCode, response.body)) {
		const body = response.body as IDataObject;
		const needed: ConfirmationNeeded = {
			needsConfirmation: true,
			done: false,
			preview: (body.preview && typeof body.preview === 'object'
				? body.preview
				: {}) as IDataObject,
			confirmationToken: typeof body.confirmationToken === 'string' ? body.confirmationToken : '',
			message:
				typeof body.errors === 'string'
					? body.errors
					: 'Nothing was done: this action waits for a yes in Nadia (Settings › AI agents › Agent permissions).',
		};
		return needed;
	}

	if (response.statusCode >= 300) {
		const body = (
			response.body && typeof response.body === 'object' ? response.body : {}
		) as JsonObject;
		throw new NodeApiError(this.getNode(), body, {
			httpCode: String(response.statusCode),
			message: errorMessage(response.body) ?? `Nadia refused the request (${response.statusCode})`,
			...(options.itemIndex !== undefined ? { itemIndex: options.itemIndex } : {}),
		});
	}

	return response.body;
}
