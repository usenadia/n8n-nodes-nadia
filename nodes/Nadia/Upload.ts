import type { IDataObject, IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';

import { nadiaApiRequest } from './GenericFunctions';

/**
 * The Upload File operation. An MP4, JPEG, PNG, WebP or GIF goes in parts of
 * 20 MB straight to the storage (`POST /uploads`, the parts to the upload
 * host, then `POST /uploads/:id/confirm`): four parts at a time, a part cut
 * by the network, a 5xx or a 429 sent again (three tries), and the parts the
 * confirm says are missing sent again before confirming once more. A server
 * that takes no parts answers a single PUT, which is done instead. A server
 * without that route (older, or self-hosted on an older release) and any
 * other type (HEIC, AVIF… which the server converts) go through
 * `POST /upload`, the whole file in one request, as before. A MOV or an M4V
 * is refused there (415): convert it to MP4 first.
 *
 * The bytes go to the upload host without the API key: the URL it hands out
 * is the credential.
 */

/** The types the upload in parts takes; anything else goes whole. */
const DIRECT_TYPES: Record<string, string> = {
	mp4: 'video/mp4',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	gif: 'image/gif',
};

/** Parts sent at once. */
export const PARALLEL_PARTS = 4;
/** Tries of one part, on a network error, a 5xx or a 429. */
export const PART_TRIES = 3;
/** Confirms of one upload: the first, then after sending what was missing. */
export const UPLOAD_ROUNDS = 4;

/** The answer of `POST /uploads`. */
interface UploadSession {
	uploadId: string;
	uploadUrl: string;
	headers?: Record<string, string>;
	/** Absent: the server takes a single PUT of the whole file. */
	partSize?: number;
	parts?: number;
}

/** What n8n's request helpers give back with `returnFullResponse`. */
interface FullResponse {
	statusCode: number;
	body: unknown;
}

/**
 * The type a file is sent in parts as, from its extension first, then from
 * its MIME type; `undefined` sends it whole through `POST /upload`.
 */
export function directType(fileName: string, mimeType: string): string | undefined {
	const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
	if (ext && DIRECT_TYPES[ext]) {
		return DIRECT_TYPES[ext];
	}
	return Object.values(DIRECT_TYPES).includes(mimeType) ? mimeType : undefined;
}

/** A network error (no status), a 5xx or a 429: worth sending again. */
const isTransient = (status: number) => status === 0 || status === 429 || status >= 500;

/** The parts a 409 UPLOAD_INCOMPLETE names. */
function missingParts(body: unknown): number[] {
	const list = (body as { missingParts?: unknown } | undefined)?.missingParts;
	return Array.isArray(list)
		? list.filter((n): n is number => Number.isInteger(n) && (n as number) > 0)
		: [];
}

/**
 * The API's error message, `{ msg }` or `{ message }` (a string, or the list
 * a validation error gives).
 */
function messageOf(body: unknown): string | undefined {
	if (!body || typeof body !== 'object') {
		return typeof body === 'string' && body ? body : undefined;
	}
	const { msg, message } = body as { msg?: unknown; message?: unknown };
	if (typeof msg === 'string') return msg;
	if (typeof message === 'string') return message;
	if (Array.isArray(message) && message.every((m) => typeof m === 'string')) {
		return message.join('; ');
	}
	return undefined;
}

const range = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The token is in the URL: it never goes into an error message. */
const hideToken = (url: string) => url.replace(/\/v2\/[^/]+/, '/v2/…');

function apiError(
	this: IExecuteFunctions,
	response: FullResponse,
	itemIndex: number,
	fallback: string,
): NodeApiError {
	const body = (response.body && typeof response.body === 'object' ? response.body : {}) as JsonObject;
	return new NodeApiError(this.getNode(), body, {
		httpCode: String(response.statusCode),
		message: messageOf(response.body) ?? fallback,
		itemIndex,
	});
}

export async function uploadBinary(
	this: IExecuteFunctions,
	itemIndex: number,
	buffer: Buffer,
	fileName: string,
	mimeType: string,
): Promise<IDataObject> {
	const type = directType(fileName, mimeType);
	if (!type) {
		return uploadWhole.call(this, buffer, fileName, mimeType);
	}

	const opened = (await nadiaApiRequest.call(
		this,
		'POST',
		'/uploads',
		{ filename: fileName, contentType: type, size: buffer.length },
		undefined,
		{ returnFullResponse: true, ignoreHttpStatusErrors: true },
	)) as FullResponse;
	// No such route: a server from before the upload in parts.
	if (opened.statusCode === 404 || opened.statusCode === 405) {
		return uploadWhole.call(this, buffer, fileName, mimeType);
	}
	if (opened.statusCode >= 300) {
		throw apiError.call(this, opened, itemIndex, `Nadia refused the upload (${opened.statusCode})`);
	}
	const session = opened.body as UploadSession;

	if (session.parts) {
		await sendParts.call(this, itemIndex, session, buffer, range(1, session.parts));
	} else {
		await sendWhole.call(this, itemIndex, session, buffer);
	}

	for (let round = 1; ; round++) {
		const confirmed = (await nadiaApiRequest.call(
			this,
			'POST',
			`/uploads/${encodeURIComponent(session.uploadId)}/confirm`,
			undefined,
			undefined,
			{ returnFullResponse: true, ignoreHttpStatusErrors: true },
		)) as FullResponse;
		if (confirmed.statusCode < 300) {
			return confirmed.body as IDataObject;
		}
		if (confirmed.statusCode !== 409 || round >= UPLOAD_ROUNDS) {
			throw apiError.call(this, confirmed, itemIndex, `Nadia could not confirm the upload (${confirmed.statusCode})`);
		}
		const missing = missingParts(confirmed.body);
		if (missing.length && session.parts) {
			// What the storage did not get: only those, then confirm again.
			await sendParts.call(this, itemIndex, session, buffer, missing);
		} else if (/^CONFIRM_IN_PROGRESS/.test(messageOf(confirmed.body) ?? '')) {
			await sleep(3000);
		} else {
			throw apiError.call(this, confirmed, itemIndex, `Nadia could not confirm the upload (${confirmed.statusCode})`);
		}
	}
}

/**
 * The whole file in one multipart request: `POST /upload`. It is a multipart
 * endpoint, so the body is a FormData and the request is not sent as JSON.
 */
async function uploadWhole(
	this: IExecuteFunctions,
	buffer: Buffer,
	fileName: string,
	mimeType: string,
): Promise<IDataObject> {
	const formData = new FormData();
	formData.append(
		'file',
		new Blob([buffer], { type: mimeType || 'application/octet-stream' }),
		fileName,
	);

	return nadiaApiRequest.call(this, 'POST', '/upload', undefined, undefined, {
		body: formData,
		json: false,
	});
}

/** Each part to `<uploadUrl>/<n>`, a few at a time, each retried. */
async function sendParts(
	this: IExecuteFunctions,
	itemIndex: number,
	session: UploadSession,
	buffer: Buffer,
	numbers: number[],
): Promise<void> {
	const queue = [...numbers];
	const size = session.partSize!;
	const worker = async () => {
		for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
			const from = (n - 1) * size;
			await put.call(
				this,
				itemIndex,
				`${session.uploadUrl}/${n}`,
				buffer.subarray(from, Math.min(from + size, buffer.length)),
				{ 'Content-Type': 'application/octet-stream' },
			);
		}
	};
	await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, queue.length) }, worker));
}

/** The single PUT of a server that takes no parts. */
function sendWhole(
	this: IExecuteFunctions,
	itemIndex: number,
	session: UploadSession,
	buffer: Buffer,
): Promise<void> {
	// The request library counts the length of the body itself.
	const headers = Object.fromEntries(
		Object.entries(session.headers ?? {}).filter(([k]) => k.toLowerCase() !== 'content-length'),
	);
	return put.call(this, itemIndex, session.uploadUrl, buffer, headers);
}

/** Reads of a long import from a URL: every 3 s, 15 minutes at most. */
export const IMPORT_POLL_MS = 3000;
export const IMPORT_TIMEOUT_MS = 15 * 60 * 1000;

/** `POST /upload-from-url` past 25 s, and `GET /upload-from-url/:id` (plan 65). */
interface UrlImport {
	id: string;
	status: 'running' | 'done' | 'failed';
	media: IDataObject | null;
	error: { statusCode: number; msg: string } | null;
}

/** An import answered 202, not yet a media (a media has a `path`). */
const isUrlImport = (v: unknown): v is UrlImport =>
	!!v &&
	typeof v === 'object' &&
	typeof (v as UrlImport).id === 'string' &&
	typeof (v as UrlImport).status === 'string' &&
	!('path' in (v as object));

/**
 * The Upload From URL operation: `POST /upload-from-url`. A long import (not
 * done within 25 s) is answered 202 by the server and goes on there; it is
 * read again here (`GET /upload-from-url/:id`) until it ends, so the node
 * still returns the media. A failed import throws the error the server would
 * have answered at once (its status and `msg`).
 */
export async function uploadFromUrl(
	this: IExecuteFunctions,
	itemIndex: number,
	url: string,
): Promise<IDataObject> {
	let current: unknown = await nadiaApiRequest.call(this, 'POST', '/upload-from-url', { url });
	if (!isUrlImport(current)) return current as IDataObject;
	const deadline = Date.now() + IMPORT_TIMEOUT_MS;
	while (isUrlImport(current) && current.status === 'running') {
		if (Date.now() >= deadline) {
			throw new NodeApiError(this.getNode(), current as unknown as JsonObject, {
				httpCode: '504',
				message: `The import from a URL ${current.id} did not end within ${IMPORT_TIMEOUT_MS / 60000} minutes`,
				itemIndex,
			});
		}
		await sleep(IMPORT_POLL_MS);
		current = await nadiaApiRequest.call(
			this,
			'GET',
			`/upload-from-url/${encodeURIComponent(current.id)}`,
		);
	}
	const end = current as UrlImport;
	if (end.status === 'done' && end.media) return end.media;
	const error = end.error ?? { statusCode: 500, msg: 'The import from a URL failed' };
	throw new NodeApiError(this.getNode(), { msg: error.msg } as JsonObject, {
		httpCode: String(error.statusCode),
		message: error.msg,
		itemIndex,
	});
}

/**
 * A PUT of raw bytes, without the API key (the URL is the credential): three
 * tries on a network error, a 5xx or a 429, none on anything else.
 */
async function put(
	this: IExecuteFunctions,
	itemIndex: number,
	url: string,
	body: Buffer,
	headers: Record<string, string>,
): Promise<void> {
	let last: NodeApiError | undefined;
	for (let attempt = 1; attempt <= PART_TRIES; attempt++) {
		let response: FullResponse | undefined;
		try {
			response = (await this.helpers.httpRequest({
				method: 'PUT',
				url,
				headers,
				body,
				returnFullResponse: true,
				ignoreHttpStatusErrors: true,
			})) as FullResponse;
		} catch (error) {
			last = new NodeApiError(this.getNode(), { message: (error as Error).message } as JsonObject, {
				message: `The upload of ${hideToken(url)} did not complete`,
				description: (error as Error).message,
				itemIndex,
			});
		}
		if (response) {
			if (response.statusCode >= 200 && response.statusCode < 300) {
				return;
			}
			last = apiError.call(this, response, itemIndex, `The upload answered ${response.statusCode}`);
			if (!isTransient(response.statusCode)) {
				throw last;
			}
		}
		if (attempt < PART_TRIES) {
			await sleep(attempt * 1000);
		}
	}
	throw last;
}
