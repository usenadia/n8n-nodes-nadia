import { createHmac } from 'crypto';
import { NadiaTrigger } from '../nodes/NadiaTrigger/NadiaTrigger.node';
import fixture from './fixtures/signed-delivery-standard.json';

const node = new NadiaTrigger();

// The fixture's secret, a `whsec_` + base64 one as Nadia hands out.
const SECRET = fixture.secret;

// Standard Webhooks: `v1,` + base64 HMAC of `<id>.<timestamp>.<body>`, keyed
// with the base64 after `whsec_`.
const sign = (id: string, timestamp: string, body: unknown) =>
	`v1,${createHmac('sha256', Buffer.from(SECRET.slice(6), 'base64'))
		.update(`${id}.${timestamp}.${JSON.stringify(body)}`)
		.digest('base64')}`;

const signed = (id: string, body: unknown) => {
	const timestamp = '1700000000';
	return {
		'webhook-id': id,
		'webhook-timestamp': timestamp,
		'webhook-signature': sign(id, timestamp, body),
	};
};

describe('NadiaTrigger description', () => {
	it('is a trigger with no input and one webhook', () => {
		expect(node.description.group).toEqual(['trigger']);
		expect(node.description.inputs).toEqual([]);
		expect(node.description.webhooks).toHaveLength(1);
	});

	it('offers every event the backend emits', () => {
		const events = node.description.properties.find((p) => p.name === 'events');
		// Listed alphabetically by label, as the n8n linter requires.
		const options = events?.options as Array<{ name: string; value: string }>;
		expect(options.map((o) => o.value).sort()).toEqual([
			'account.connected',
			'account.disconnected',
			'account.needs_reconnect',
			'approval.approved',
			'approval.rejected',
			'approval.requested',
			'automation.email_captured',
			'automation.triggered',
			'comment.received',
			'dm.deleted',
			'dm.received',
			'dm.sent',
			'inbox.updated',
			'post.account_failed',
			'post.account_published',
			'post.account_waiting',
			'post.deleted',
			'post.failed',
			'post.partially_published',
			'post.published',
			'post.scheduled',
			'team.member_joined',
		]);
		expect(options.map((o) => o.name)).toEqual(options.map((o) => o.name).sort());
	});
});

/** What n8n's helper answers: the body, or `{ statusCode, body }` with `returnFullResponse`. */
const answer = (req: { returnFullResponse?: boolean }, statusCode: number, body: unknown) =>
	req.returnFullResponse ? { statusCode, body, headers: {} } : body;

const confirmation = (token: string) => ({
	needsConfirmation: true,
	preview: { action: 'webhook.delete', request: 'DELETE /public/v1/webhooks/wh-1' },
	confirmationToken: token,
	errors: 'Nothing was done.',
});

describe('webhookMethods', () => {
	const makeHook = (overrides: Record<string, unknown> = {}) => {
		const staticData: Record<string, unknown> = (overrides.staticData as never) ?? {};
		const httpRequestWithAuthentication = jest
			.fn()
			.mockImplementation(async (_credential: string, req: { returnFullResponse?: boolean }) =>
				answer(req, 200, { id: 'wh-1', secret: SECRET }),
			);
		return {
			staticData,
			httpRequestWithAuthentication,
			context: {
				getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
				getWorkflowStaticData: () => staticData,
				getNodeWebhookUrl: () => 'https://n8n.example.com/webhook/abc',
				getWorkflow: () => ({ name: 'My flow' }),
				getNodeParameter: (name: string, fallback?: unknown) =>
					name === 'events' ? ['post.published'] : (fallback ?? []),
				helpers: { httpRequestWithAuthentication },
				getNode: () => ({ name: 'Nadia Trigger' }),
				...overrides,
			},
		};
	};

	// The whole point of the backend work: the trigger registers its own URL.
	it('registers the webhook and stores its ID and secret', async () => {
		const { context, staticData, httpRequestWithAuthentication } = makeHook();

		await node.webhookMethods.default.create.call(context as never);

		const [, options] = httpRequestWithAuthentication.mock.calls[0];
		expect(options.method).toBe('POST');
		expect(options.url).toBe('https://h/api/public/v1/webhooks');
		expect(options.body).toMatchObject({
			url: 'https://n8n.example.com/webhook/abc',
			events: ['post.published'],
		});
		expect(staticData).toEqual({ webhookId: 'wh-1', secret: SECRET });
	});

	it('reports missing when nothing was registered yet', async () => {
		const { context } = makeHook();
		await expect(node.webhookMethods.default.checkExists.call(context as never)).resolves.toBe(
			false,
		);
	});

	// A webhook deleted from the Nadia UI must come back as missing, not as a
	// duplicate registration.
	it('forgets a webhook the API no longer knows', async () => {
		const staticData: Record<string, unknown> = { webhookId: 'gone', secret: SECRET };
		const { context } = makeHook({
			staticData,
			helpers: {
				httpRequestWithAuthentication: jest
					.fn()
					.mockRejectedValue(
						// The shape n8n's helper really throws: an Axios error.
						Object.assign(new Error('Request failed with status code 404'), {
							response: { status: 404, data: { msg: 'Webhook not found' } },
						}),
					),
			},
		});

		await expect(node.webhookMethods.default.checkExists.call(context as never)).resolves.toBe(
			false,
		);
		expect(staticData.webhookId).toBeUndefined();
		expect(staticData.secret).toBeUndefined();
	});

	// The review of 0.5.0: any error used to read as « missing », so n8n
	// registered a second webhook while the first kept delivering.
	it.each([
		['401', { httpCode: '401' }],
		['429', { httpCode: '429' }],
		['500', { response: { status: 500 } }],
		['a network error', { code: 'ECONNRESET' }],
	])('keeps the webhook and throws on %s', async (_label, shape) => {
		const staticData: Record<string, unknown> = { webhookId: 'wh-1', secret: SECRET };
		const { context } = makeHook({
			staticData,
			helpers: {
				httpRequestWithAuthentication: jest
					.fn()
					.mockRejectedValue(Object.assign(new Error('boom'), shape)),
			},
		});

		await expect(node.webhookMethods.default.checkExists.call(context as never)).rejects.toThrow();
		expect(staticData).toEqual({ webhookId: 'wh-1', secret: SECRET });
	});

	it('keeps a webhook whose deletion failed, and deletes it on the next activation', async () => {
		const staticData: Record<string, unknown> = { webhookId: 'wh-1', secret: SECRET };
		const logger = { warn: jest.fn(), debug: jest.fn() };
		const { context, httpRequestWithAuthentication } = makeHook({ staticData, logger });
		httpRequestWithAuthentication.mockImplementationOnce(async (_c: string, req: never) =>
			answer(req, 503, { msg: 'down' }),
		);

		await expect(node.webhookMethods.default.delete.call(context as never)).resolves.toBe(false);
		expect(staticData).toMatchObject({ webhookId: 'wh-1', deletePending: true });

		await expect(node.webhookMethods.default.checkExists.call(context as never)).resolves.toBe(
			false,
		);
		expect(httpRequestWithAuthentication.mock.calls[1][1]).toMatchObject({
			method: 'DELETE',
			url: 'https://h/api/public/v1/webhooks/wh-1',
		});
		expect(staticData).toEqual({});
	});

	it('says what to do when the pending deletion keeps failing', async () => {
		const staticData: Record<string, unknown> = { webhookId: 'wh-1', deletePending: true };
		const { context, httpRequestWithAuthentication } = makeHook({ staticData });
		httpRequestWithAuthentication.mockImplementation(async (_c: string, req: never) =>
			answer(req, 403, { msg: 'Forbidden' }),
		);

		await expect(
			node.webhookMethods.default.checkExists.call(context as never),
		).rejects.toMatchObject({
			message: 'Nadia could not delete the previous webhook of this trigger',
			description: expect.stringContaining('Settings → Webhooks'),
		});
		expect(staticData.webhookId).toBe('wh-1');
	});

	it('counts a webhook already gone as deleted', async () => {
		const staticData: Record<string, unknown> = { webhookId: 'wh-1', secret: SECRET };
		const { context, httpRequestWithAuthentication } = makeHook({ staticData });
		httpRequestWithAuthentication.mockImplementationOnce(async (_c: string, req: never) =>
			answer(req, 404, { msg: 'Webhook not found' }),
		);

		await expect(node.webhookMethods.default.delete.call(context as never)).resolves.toBe(true);
		expect(staticData).toEqual({});
	});

	it('reads the channels from Additional Options in version 2', async () => {
		const { context, httpRequestWithAuthentication } = makeHook({
			getNode: () => ({ name: 'Nadia Trigger', typeVersion: 2 }),
			getNodeParameter: (name: string, fallback?: unknown) =>
				name === 'events'
					? ['post.published']
					: name === 'additionalOptions'
						? { channelIds: ['c1'] }
						: fallback,
		});

		await node.webhookMethods.default.create.call(context as never);

		expect(httpRequestWithAuthentication.mock.calls[0][1].body.integrations).toEqual([{ id: 'c1' }]);
	});

	it('reads the channels from the node itself in version 1', async () => {
		const { context, httpRequestWithAuthentication } = makeHook({
			getNodeParameter: (name: string, fallback?: unknown) =>
				name === 'events' ? ['post.published'] : name === 'channelIds' ? ['c9'] : fallback,
		});

		await node.webhookMethods.default.create.call(context as never);

		expect(httpRequestWithAuthentication.mock.calls[0][1].body.integrations).toEqual([{ id: 'c9' }]);
	});

	it('deletes the webhook on deactivation', async () => {
		const staticData: Record<string, unknown> = { webhookId: 'wh-1', secret: SECRET };
		const { context, httpRequestWithAuthentication } = makeHook({ staticData });

		await node.webhookMethods.default.delete.call(context as never);

		expect(httpRequestWithAuthentication.mock.calls[0][1]).toMatchObject({
			method: 'DELETE',
			url: 'https://h/api/public/v1/webhooks/wh-1',
		});
		expect(staticData).toEqual({});
	});

	// Deleting a webhook waits for a yes by default: turning the workflow off
	// is that yes, or the webhook would stay and deliver to a dead URL.
	it('confirms a deletion that waits for a yes', async () => {
		const staticData: Record<string, unknown> = { webhookId: 'wh-1', secret: SECRET };
		const { context, httpRequestWithAuthentication } = makeHook({ staticData });
		httpRequestWithAuthentication
			.mockImplementationOnce(async (_c: string, req: never) => answer(req, 428, confirmation('tok-9')))
			.mockImplementationOnce(async (_c: string, req: never) => answer(req, 200, { id: 'wh-1' }));

		await node.webhookMethods.default.delete.call(context as never);

		expect(httpRequestWithAuthentication).toHaveBeenCalledTimes(2);
		expect(httpRequestWithAuthentication.mock.calls[1][1]).toMatchObject({
			method: 'DELETE',
			url: 'https://h/api/public/v1/webhooks/wh-1',
			qs: { confirmationToken: 'tok-9' },
		});
		expect(staticData).toEqual({});
	});
});

describe('webhook()', () => {
	const makeWebhook = (body: unknown, headers: Record<string, string>, verify = true) => ({
		getRequestObject: () => ({}),
		getHeaderData: () => headers,
		getBodyData: () => body,
		getNodeParameter: (name: string, fallback?: unknown) => {
			if (name === 'verifySignature') return verify;
			if (name === 'events') return ['post.published'];
			return fallback;
		},
		getWorkflowStaticData: () => ({ secret: SECRET }),
		helpers: { returnJsonArray: (d: unknown) => [{ json: d }] },
		getNode: () => ({ name: 'Nadia Trigger' }),
		getResponseObject: () => response,
	});

	const response = { status: jest.fn(), json: jest.fn() };
	beforeEach(() => {
		response.status.mockReset().mockReturnValue(response);
		response.json.mockReset();
	});

	const body = {
		type: 'post.published',
		id: 'd1',
		timestamp: '2026-12-14T09:00:00.000Z',
		workspace_id: null,
		data: { id: 'post-1' },
	};

	it('accepts a correctly signed delivery', async () => {
		const context = makeWebhook(body, signed('d1', body));

		const result = await node.webhook.call(context as never);

		expect(result.workflowData).toEqual([[{ json: body }]]);
	});

	it('rejects a forged signature', async () => {
		const context = makeWebhook(body, {
			'webhook-id': 'd1',
			'webhook-timestamp': '1700000000',
			'webhook-signature': 'v1,ZGVhZGJlZWY=',
		});

		// Answered by the node, not thrown: a 500 would be retried by Nadia.
		await expect(node.webhook.call(context as never)).resolves.toEqual({ noWebhookResponse: true });
		expect(response.status).toHaveBeenCalledWith(401);
		expect(response.json).toHaveBeenCalledWith({ error: 'Nadia signature does not match' });
	});

	it('rejects a delivery with no signature headers', async () => {
		const context = makeWebhook(body, {});
		await expect(node.webhook.call(context as never)).resolves.toEqual({ noWebhookResponse: true });
		expect(response.status).toHaveBeenCalledWith(400);
		expect(response.json).toHaveBeenCalledWith({
			error: 'Delivery is missing its Nadia signature headers',
		});
	});

	it('lets an unsigned delivery through when verification is off', async () => {
		const context = makeWebhook(body, {}, false);
		const result = await node.webhook.call(context as never);
		expect(result.workflowData).toEqual([[{ json: body }]]);
	});

	it('verifies by default in version 2, and not when the option is turned off', async () => {
		const v2 = (options: Record<string, unknown>) => ({
			...makeWebhook(body, {}),
			getNode: () => ({ name: 'Nadia Trigger', typeVersion: 2 }),
			getNodeParameter: (name: string, fallback?: unknown) =>
				name === 'events' ? ['post.published'] : name === 'additionalOptions' ? options : fallback,
		});

		await expect(node.webhook.call(v2({}) as never)).resolves.toEqual({ noWebhookResponse: true });
		expect(response.status).toHaveBeenCalledWith(400);

		const result = await node.webhook.call(v2({ verifySignature: false }) as never);
		expect(result.workflowData).toEqual([[{ json: body }]]);
	});

	it('drops an event the node did not subscribe to', async () => {
		const other = { type: 'dm.received', id: 'd2', timestamp: '', workspace_id: null, data: {} };
		const context = makeWebhook(other, signed('d2', other));

		const result = await node.webhook.call(context as never);

		// Nothing to run: n8n answers 200 and creates no execution.
		expect(result).toEqual({});
	});
});
