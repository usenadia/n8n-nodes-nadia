import { NadiaTrigger } from '../nodes/NadiaTrigger/NadiaTrigger.node';
// Byte-for-byte copies of the shared contract fixtures that the server, the
// SDKs and this node all replay (nadia monorepo: apps/server/contract/
// signed-delivery-standard.json, and signed-delivery.json for the format of
// before). They are copied rather than read by path because this package is
// published from a mirror that holds this folder alone.
// `node scripts/check-n8n-contract.mjs` fails when the copies drift.
import fixture from './fixtures/signed-delivery-standard.json';
import before from './fixtures/signed-delivery.json';

const node = new NadiaTrigger();

// n8n hands header names lower-cased.
const lowerCase = (headers: Record<string, string>) =>
	Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

const deliver = ({
	rawBody,
	body = JSON.parse(rawBody ?? fixture.body),
	headers = lowerCase(fixture.headers),
	secret = fixture.secret,
}: {
	rawBody?: string;
	body?: unknown;
	headers?: Record<string, string>;
	secret?: string;
}) => {
	const response = { status: jest.fn(), json: jest.fn() };
	response.status.mockReturnValue(response);
	return node.webhook
		.call({
			// n8n's body parser keeps the bytes it read as `rawBody` (a Buffer) before
			// parsing JSON; without it the node falls back to JSON.stringify(body).
			getRequestObject: () => (rawBody === undefined ? {} : { rawBody: Buffer.from(rawBody) }),
			getHeaderData: () => headers,
			getBodyData: () => body,
			getNodeParameter: (name: string, fallback?: unknown) => {
				if (name === 'verifySignature') return true;
				if (name === 'events') return ['post.published'];
				return fallback;
			},
			getWorkflowStaticData: () => ({ secret }),
			helpers: { returnJsonArray: (d: unknown) => [{ json: d }] },
			getNode: () => ({ name: 'Nadia Trigger' }),
			getResponseObject: () => response,
		} as never)
		.then((result) => ({
			...result,
			status: response.status.mock.calls[0]?.[0] as number | undefined,
			error: (response.json.mock.calls[0]?.[0] as { error?: string } | undefined)?.error,
		}));
};

// A refused delivery is answered 401 by the node itself and starts nothing: a
// thrown error would become a 500, which Nadia retries for about 41 hours for nothing.
const refused = { noWebhookResponse: true, status: 401, error: 'Nadia signature does not match' };

describe('signed delivery contract (shared fixture)', () => {
	it('accepts the delivery as n8n receives it (raw body kept), and outputs the envelope', async () => {
		const result = await deliver({ rawBody: fixture.body });
		expect(result.workflowData).toEqual([[{ json: fixture.delivery }]]);
	});

	// The fallback only holds if re-serialising the parsed body gives back the
	// bytes that were signed — which is what the server sends (JSON.stringify).
	it('re-serialises the parsed body to the exact signed bytes', () => {
		expect(JSON.stringify(fixture.delivery)).toBe(fixture.body);
	});

	it('accepts the delivery when n8n did not keep the raw body', async () => {
		const result = await deliver({ body: fixture.delivery });
		expect(result.workflowData).toEqual([[{ json: fixture.delivery }]]);
	});

	it('rejects a tampered body', async () => {
		await expect(deliver({ rawBody: fixture.tampered.body })).resolves.toMatchObject(refused);
	});

	it('rejects a tampered body even without the raw body', async () => {
		await expect(deliver({ body: JSON.parse(fixture.tampered.body) })).resolves.toMatchObject(
			refused,
		);
	});

	it('rejects a delivery checked with the wrong secret', async () => {
		await expect(
			deliver({ rawBody: fixture.body, secret: fixture.tampered.wrongSecret }),
		).resolves.toMatchObject(refused);
	});

	// The timestamp and the id are part of what is signed: swapping one breaks the signature.
	it('rejects a delivery whose timestamp was swapped', async () => {
		const headers = {
			...lowerCase(fixture.headers),
			'webhook-timestamp': fixture.tampered.staleTimestamp,
		};
		await expect(deliver({ rawBody: fixture.body, headers })).resolves.toMatchObject(refused);
	});

	it('rejects a delivery whose webhook-id was swapped', async () => {
		const headers = { ...lowerCase(fixture.headers), 'webhook-id': 'another-id' };
		await expect(deliver({ rawBody: fixture.body, headers })).resolves.toMatchObject(refused);
	});

	it('accepts a header that carries several signatures', async () => {
		const headers = {
			...lowerCase(fixture.headers),
			'webhook-signature': `v1,bm90IHRoaXMgb25l ${fixture.headers['webhook-signature']}`,
		};
		const result = await deliver({ rawBody: fixture.body, headers });
		expect(result.workflowData).toEqual([[{ json: fixture.delivery }]]);
	});
});

// A Nadia server of before, and the webhooks registered with it, still sign
// with X-Nadia-Signature and send `event` / `occurredAt`: accepted, and handed
// on in today's envelope.
describe('signed delivery of before (shared fixture)', () => {
	const old = { headers: lowerCase(before.headers), secret: before.secret };

	it('accepts it and outputs it in the envelope of today', async () => {
		const result = await deliver({ rawBody: before.body, ...old });
		expect(result.workflowData).toEqual([
			[
				{
					json: {
						type: before.delivery.event,
						id: before.delivery.id,
						timestamp: before.delivery.occurredAt,
						workspace_id: null,
						data: before.delivery.data,
					},
				},
			],
		]);
	});

	it('rejects a tampered body', async () => {
		await expect(deliver({ rawBody: before.tampered.body, ...old })).resolves.toMatchObject(
			refused,
		);
	});

	it('rejects a delivery whose timestamp was swapped', async () => {
		const headers = { ...old.headers, 'x-nadia-timestamp': before.tampered.staleTimestamp };
		await expect(
			deliver({ rawBody: before.body, headers, secret: before.secret }),
		).resolves.toMatchObject(refused);
	});
});
