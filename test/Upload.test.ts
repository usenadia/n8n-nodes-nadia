import { NodeApiError } from 'n8n-workflow';

import { Nadia } from '../nodes/Nadia/Nadia.node';
import { directType } from '../nodes/Nadia/Upload';

// The retries wait between tries; the tests do not.
jest.mock('n8n-workflow', () => ({
	...jest.requireActual('n8n-workflow'),
	sleep: jest.fn().mockResolvedValue(undefined),
}));

const node = new Nadia();
const PART = 20 * 1024 * 1024;

type Status = number | 'throw' | 'drop' | 0;

interface Request {
	method: string;
	url: string;
	headers?: Record<string, string>;
	body?: unknown;
	returnFullResponse?: boolean;
	ignoreHttpStatusErrors?: boolean;
	json?: boolean;
}

interface Call {
	via: 'api' | 'plain';
	method: string;
	url: string;
	body?: unknown;
	headers?: Record<string, string>;
}

/**
 * The server and the upload Worker of the upload in parts, in memory, behind
 * n8n's two request helpers: `httpRequestWithAuthentication` (the API, with
 * the key) and `httpRequest` (the bytes, without it). Both honour
 * `returnFullResponse` and `ignoreHttpStatusErrors` as n8n does: without the
 * latter, a 4xx or 5xx is thrown. `fail(n, try)` gives what a part gets:
 * 0 = taken, a status, 'throw' = the network cut, 'drop' = 200 though it
 * never arrived (lost on the way).
 */
const fakeNadia = ({
	size,
	parts = true,
	routeMissing = false,
	fail = () => 0,
}: {
	size: number;
	parts?: boolean;
	routeMissing?: boolean;
	fail?: (n: number, attempt: number) => Status;
}) => {
	const got = new Map<number, Buffer>();
	const tries = new Map<number, number>();
	const calls: Call[] = [];
	let confirms = 0;

	const answer = (req: Request, statusCode: number, body: unknown) => {
		if (statusCode >= 400 && !req.ignoreHttpStatusErrors) {
			throw Object.assign(new Error(`Request failed with status code ${statusCode}`), {
				httpCode: String(statusCode),
				response: { status: statusCode, data: body },
			});
		}
		return req.returnFullResponse ? { statusCode, body, headers: {} } : body;
	};

	const api = async (credential: string, req: Request) => {
		expect(credential).toBe('nadiaApi');
		const path = req.url.replace('https://h/api', '');
		calls.push({ via: 'api', method: req.method, url: path, body: req.body });
		if (req.method === 'POST' && path === '/public/v1/uploads') {
			if (routeMissing) {
				return answer(req, 404, { message: 'Cannot POST /public/v1/uploads', statusCode: 404 });
			}
			const body = req.body as { size: number; contentType: string };
			return answer(
				req,
				201,
				parts
					? {
							uploadId: 'u1',
							uploadUrl: 'https://upload.test/v2/tok',
							method: 'PUT',
							headers: { 'Content-Type': 'application/octet-stream' },
							partSize: PART,
							parts: Math.max(1, Math.ceil(body.size / PART)),
						}
					: {
							uploadId: 'u1',
							uploadUrl: 'https://nadia.test/api/uploads/u1.secret',
							method: 'PUT',
							headers: { 'Content-Type': body.contentType, 'Content-Length': String(body.size) },
						},
			);
		}
		if (req.method === 'POST' && path === '/public/v1/uploads/u1/confirm') {
			confirms++;
			const n = parts ? Math.max(1, Math.ceil(size / PART)) : 1;
			const missing: number[] = [];
			for (let i = 1; i <= n; i++) if (!got.has(i)) missing.push(i);
			if (missing.length) {
				return answer(req, 409, {
					statusCode: 409,
					message: `UPLOAD_INCOMPLETE: parts ${missing.join(', ')}`,
					missingParts: missing,
				});
			}
			return answer(req, 201, { id: 'm1', path: 'https://media.test/m1.mp4', size });
		}
		if (req.method === 'POST' && path === '/public/v1/upload') {
			const form = req.body as FormData;
			const file = form.get('file') as File;
			calls[calls.length - 1].body = { name: file.name, type: file.type, size: file.size };
			return answer(req, 201, { id: 'm2', path: 'https://media.test/m2.heic' });
		}
		return answer(req, 500, { message: `unexpected ${req.method} ${path}` });
	};

	const plain = async (req: Request) => {
		calls.push({ via: 'plain', method: req.method, url: req.url, headers: req.headers });
		const bytes = req.body as Buffer;
		if (req.url.startsWith('https://upload.test/v2/tok/')) {
			const n = Number(req.url.split('/').pop());
			const attempt = (tries.get(n) ?? 0) + 1;
			tries.set(n, attempt);
			const status = fail(n, attempt);
			if (status === 'throw') throw new Error('socket hang up');
			if (status === 'drop') return answer(req, 200, { part: n });
			if (status) {
				return answer(req, status, { statusCode: status, message: `UPLOAD_PART_FAILED: injected ${status}` });
			}
			got.set(n, Buffer.from(bytes));
			return answer(req, 200, { uploadId: 'u1', part: n, size: bytes.length });
		}
		if (req.url === 'https://nadia.test/api/uploads/u1.secret') {
			got.set(1, Buffer.from(bytes));
			return answer(req, 201, { uploadId: 'u1', size: bytes.length });
		}
		return answer(req, 500, { message: `unexpected ${req.method} ${req.url}` });
	};

	const joined = () => {
		const out = Buffer.alloc(size);
		for (const [n, b] of got) b.copy(out, (n - 1) * PART);
		return out;
	};

	return {
		api: jest.fn(api),
		plain: jest.fn(plain),
		calls,
		tries,
		joined,
		confirms: () => confirms,
	};
};

const bytesOf = (n: number) => {
	const b = Buffer.alloc(n);
	for (let i = 0; i < n; i++) b[i] = (i * 2654435761) >>> 24;
	return b;
};

const run = async (
	server: ReturnType<typeof fakeNadia>,
	file: { bytes: Buffer; fileName?: string; mimeType?: string },
) => {
	const context = {
		getInputData: () => [{ json: {}, binary: { data: {} } }],
		getNodeParameter: (name: string) => (name === 'operation' ? 'uploadFile' : 'data'),
		getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
		helpers: {
			assertBinaryData: () => ({ fileName: file.fileName, mimeType: file.mimeType ?? '' }),
			getBinaryDataBuffer: async () => file.bytes,
			httpRequestWithAuthentication: server.api,
			httpRequest: server.plain,
			returnJsonArray: (data: unknown) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
			constructExecutionMetaData: (items: unknown[]) => items,
		},
		continueOnFail: () => false,
		getNode: () => ({ name: 'Nadia', type: 'n8n-nodes-nadia.nadia', typeVersion: 1 }),
	};
	const [out] = await node.execute.call(context as never);
	return out[0].json;
};

describe('Upload File, in parts (plan 83)', () => {
	it('sends an mp4 in parts of 20 MB, without the API key, and returns the media', async () => {
		const size = 2 * PART + 12345;
		const bytes = bytesOf(size);
		const s = fakeNadia({ size });

		const media = await run(s, { bytes, fileName: 'reel.mp4', mimeType: 'video/mp4' });

		expect(media).toEqual({ id: 'm1', path: 'https://media.test/m1.mp4', size });
		expect(s.calls[0]).toMatchObject({
			via: 'api',
			url: '/public/v1/uploads',
			body: { filename: 'reel.mp4', contentType: 'video/mp4', size },
		});
		const puts = s.calls.filter((c) => c.method === 'PUT');
		expect(puts).toHaveLength(3);
		// The bytes go by the plain helper: the credential is never attached.
		expect(puts.every((c) => c.via === 'plain')).toBe(true);
		expect(puts.every((c) => !Object.keys(c.headers ?? {}).some((h) => /authorization/i.test(h)))).toBe(true);
		expect(s.joined().equals(bytes)).toBe(true);
		expect(s.confirms()).toBe(1);
	});

	it('sends again a part cut by the network, a 5xx or a 429, and a part confirm says is missing', async () => {
		const size = 4 * PART + 7;
		const bytes = bytesOf(size);
		const s = fakeNadia({
			size,
			fail: (n, t) =>
				n === 1 && t === 1
					? 'throw'
					: n === 2 && t === 1
						? 502
						: n === 3 && t <= 2
							? t === 1
								? 429
								: 524
							: n === 4 && t === 1
								? 'drop'
								: 0,
		});

		const media = await run(s, { bytes, fileName: 'reel.mp4' });

		expect(media.id).toBe('m1');
		expect(s.tries.get(1)).toBe(2);
		expect(s.tries.get(2)).toBe(2);
		expect(s.tries.get(3)).toBe(3);
		expect(s.tries.get(4)).toBe(2); // sent again from missingParts
		expect(s.tries.get(5)).toBe(1); // a part that arrived is not sent again
		expect(s.confirms()).toBe(2);
		expect(s.joined().equals(bytes)).toBe(true);
	});

	it('stops at once on a refusal that is not passing (410), without the token in the message', async () => {
		const s = fakeNadia({ size: 10, fail: () => 410 });

		const error = await run(s, { bytes: bytesOf(10), fileName: 'a.png' }).catch((e) => e);

		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toMatch(/^UPLOAD_PART_FAILED: injected 410/);
		expect(s.tries.get(1)).toBe(1);
		expect(s.confirms()).toBe(0);
	});

	it('gives up on a part after three tries', async () => {
		const s = fakeNadia({ size: 10, fail: () => 'throw' });

		const error = await run(s, { bytes: bytesOf(10), fileName: 'a.png' }).catch((e) => e);

		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toBe('The upload of https://upload.test/v2/…/1 did not complete');
		expect(s.tries.get(1)).toBe(3);
	});

	it('stops after the last round when parts keep missing', async () => {
		const s = fakeNadia({ size: 10, fail: () => 'drop' });

		const error = await run(s, { bytes: bytesOf(10), fileName: 'a.png' }).catch((e) => e);

		expect(error.message).toMatch(/^UPLOAD_INCOMPLETE/);
		expect(s.confirms()).toBe(4);
	});

	it('does a single PUT of the whole file on a server that takes no parts', async () => {
		const bytes = bytesOf(1000);
		const s = fakeNadia({ size: 1000, parts: false });

		const media = await run(s, { bytes, fileName: 'cover.png', mimeType: 'image/png' });

		expect(media.id).toBe('m1');
		const put = s.calls.find((c) => c.method === 'PUT')!;
		expect(put.url).toBe('https://nadia.test/api/uploads/u1.secret');
		expect(put.headers).toEqual({ 'Content-Type': 'image/png' });
		expect(s.joined().equals(bytes)).toBe(true);
	});

	it('sends the whole file through /upload to a server without the route (404)', async () => {
		const s = fakeNadia({ size: 10, routeMissing: true });

		const media = await run(s, { bytes: bytesOf(10), fileName: 'a.png', mimeType: 'image/png' });

		expect(media.id).toBe('m2');
		expect(s.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
			'POST /public/v1/uploads',
			'POST /public/v1/upload',
		]);
		expect(s.calls[1].body).toEqual({ name: 'a.png', type: 'image/png', size: 10 });
	});

	it('sends a type the parts do not take (HEIC, MOV…) whole through /upload', async () => {
		const s = fakeNadia({ size: 10 });

		const media = await run(s, { bytes: bytesOf(10), fileName: 'IMG_1.HEIC', mimeType: 'image/heic' });

		expect(media.id).toBe('m2');
		expect(s.calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST /public/v1/upload']);
	});

	it('reads the type from the extension first, then from the MIME type', () => {
		expect(directType('reel.MP4', '')).toBe('video/mp4');
		expect(directType('photo.jpg', 'application/octet-stream')).toBe('image/jpeg');
		expect(directType('file', 'image/webp')).toBe('image/webp');
		expect(directType('clip.mov', 'video/quicktime')).toBeUndefined();
		expect(directType('photo.avif', 'image/avif')).toBeUndefined();
	});
});

describe('Upload From URL (plan 65)', () => {
	const MEDIA = { id: 'm1', name: 'a.mp4', originalName: null, path: 'https://media.test/a.mp4', thumbnail: null, alt: null };
	const RUNNING = { id: 'i1', status: 'running', media: null, error: null, createdAt: 'x', finishedAt: null };

	const runFromUrl = async (answers: unknown[]) => {
		const calls: { method: string; url: string; body?: unknown }[] = [];
		const api = jest.fn(async (_credential: string, req: Request) => {
			calls.push({ method: req.method, url: req.url.replace('https://h/api', ''), body: req.body });
			const next = answers.shift();
			if (next instanceof Error) throw next;
			return next;
		});
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string) =>
				name === 'operation' ? 'uploadFromUrl' : name === 'fileUrl' ? 'https://cdn.example/a.mp4' : undefined,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication: api,
				returnJsonArray: (data: unknown) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
				constructExecutionMetaData: (items: unknown[]) => items,
			},
			continueOnFail: () => false,
			getNode: () => ({ name: 'Nadia', type: 'n8n-nodes-nadia.nadia', typeVersion: 1 }),
		};
		const run = async () => {
			const [out] = await node.execute.call(context as never);
			return out[0].json;
		};
		return { calls, run };
	};

	it('returns the media at once when the import is fast, as before', async () => {
		const { calls, run } = await runFromUrl([MEDIA]);
		expect(await run()).toEqual(MEDIA);
		expect(calls).toEqual([{ method: 'POST', url: '/public/v1/upload-from-url', body: { url: 'https://cdn.example/a.mp4' } }]);
	});

	it('reads a long import (202) again until its media', async () => {
		const { calls, run } = await runFromUrl([RUNNING, RUNNING, { ...RUNNING, status: 'done', media: MEDIA }]);
		expect(await run()).toEqual(MEDIA);
		expect(calls.slice(1).map((c) => `${c.method} ${c.url}`)).toEqual([
			'GET /public/v1/upload-from-url/i1',
			'GET /public/v1/upload-from-url/i1',
		]);
	});

	it('throws the error the call would have answered when the import failed', async () => {
		const { run } = await runFromUrl([
			RUNNING,
			{ ...RUNNING, status: 'failed', error: { statusCode: 400, msg: 'URL_UNREACHABLE: The URL answered 403. A signed URL may have expired: ask for a fresh one.' } },
		]);
		const err = await run().catch((e: unknown) => e);
		expect(err).toBeInstanceOf(NodeApiError);
		expect((err as NodeApiError).message).toBe('URL_UNREACHABLE: The URL answered 403. A signed URL may have expired: ask for a fresh one.');
		expect((err as NodeApiError).httpCode).toBe('400');
	});
});
