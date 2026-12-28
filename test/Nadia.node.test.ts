import { Nadia } from '../nodes/Nadia/Nadia.node';
import { NadiaApi } from '../credentials/NadiaApi.credentials';

const node = new Nadia();

describe('Nadia node description', () => {
	it('is usable as an AI Agent tool', () => {
		expect(node.description.usableAsTool).toBe(true);
	});

	it('requires the nadiaApi credential', () => {
		expect(node.description.credentials).toEqual([{ name: 'nadiaApi', required: true }]);
	});

	it('gives every parameter a default', () => {
		for (const property of node.description.properties) {
			expect(property).toHaveProperty('default');
		}
	});

	it('exposes the operations the plan promises', () => {
		const operation = node.description.properties.find((p) => p.name === 'operation');
		const values = (operation?.options as Array<{ value: string }>).map((o) => o.value);
		expect(values).toEqual(
			expect.arrayContaining([
				'createPost',
				'deletePost',
				'findFreeSlot',
				'getAnalytics',
				'getChannels',
				'getChannelSettings',
				'getPosts',
				'getWorkspaces',
				'uploadFile',
				'uploadFromUrl',
				'createContent',
				'getContents',
				'moveContent',
				'updateContent',
				'getComments',
				'replyToComment',
				'getConversation',
				'sendMessage',
			]),
		);
	});

	// Upstream's node makes you paste a channel UUID by hand. The dropdown is
	// the single biggest reason this package exists.
	it('loads channels and workspaces from the API', () => {
		expect(Object.keys(node.methods.loadOptions)).toEqual(
			expect.arrayContaining(['getChannels', 'getWorkspaces']),
		);
	});

	it('maps provider settings instead of asking for free-form key/value', () => {
		const settings = node.description.properties.find((p) => p.name === 'settings');
		expect(settings?.type).toBe('resourceMapper');
		expect(Object.keys(node.methods.resourceMapping)).toContain('getChannelSettingsMapping');
	});

	it('narrows the channel list by workspace', () => {
		const channel = node.description.properties.find((p) => p.name === 'channelId');
		expect(channel?.typeOptions?.loadOptionsDependsOn).toEqual(['workspaceId']);
	});
});

describe('getChannels', () => {
	const makeContext = (channels: unknown[], workspaceId = '') => {
		const httpRequestWithAuthentication = jest.fn().mockResolvedValue(channels);
		return {
			context: {
				getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
				getCurrentNodeParameter: jest.fn().mockReturnValue(workspaceId),
				helpers: { httpRequestWithAuthentication },
				getNode: () => ({ name: 'Nadia' }),
			},
			httpRequestWithAuthentication,
		};
	};

	it('hides disabled channels and labels them with their provider', async () => {
		const { context } = makeContext([
			{ id: '1', name: 'Malta Expat', identifier: 'instagram-standalone' },
			{ id: '2', name: 'Broken', identifier: 'tiktok', disabled: true },
		]);

		const options = await node.methods.loadOptions.getChannels.call(context as never);

		expect(options).toEqual([{ name: 'Malta Expat (instagram-standalone)', value: '1' }]);
	});

	it('labels a channel with its workspace', async () => {
		const { context } = makeContext([
			{ id: '1', name: 'Malta Expat', identifier: 'tiktok', workspace: { id: 'w1', name: 'Malta' } },
		]);

		const options = await node.methods.loadOptions.getChannels.call(context as never);

		expect(options).toEqual([{ name: 'Malta Expat (tiktok) — Malta', value: '1' }]);
	});

	it('passes the workspace as the `workspace` filter', async () => {
		const { context, httpRequestWithAuthentication } = makeContext([], 'ws-1');

		await node.methods.loadOptions.getChannels.call(context as never);

		expect(httpRequestWithAuthentication.mock.calls[0][1].qs).toEqual({ workspace: 'ws-1' });
	});
});

describe('getWorkspaces', () => {
	// The workspace field is optional with a '' default: without an entry of that
	// value n8n flags it red (« The value "" is not supported! »).
	it('offers an « All Workspaces » entry for the empty default', async () => {
		const context = {
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication: jest.fn().mockResolvedValue([{ id: 'w1', name: 'Malta', channels: ['1'] }]),
			},
			getNode: () => ({ name: 'Nadia' }),
		};

		const options = await node.methods.loadOptions.getWorkspaces.call(context as never);

		expect(options).toEqual([
			{ name: 'All Workspaces', value: '' },
			{ name: 'Malta', value: 'w1' },
		]);
	});
});

describe('Create Post', () => {
	const execute = async (params: Record<string, unknown>, answer: unknown = [{ postId: 'p1' }]) => {
		const httpRequestWithAuthentication = jest.fn().mockResolvedValue(answer);
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				name === 'operation' ? 'createPost' : name in params ? params[name] : fallback,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication,
				returnJsonArray: (data: unknown) =>
					(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
				constructExecutionMetaData: (items: unknown[]) => items,
			},
			continueOnFail: () => false,
			getNode: () => ({ name: 'Nadia' }),
		};
		const [items] = await node.execute.call(context as never);
		return { items, body: httpRequestWithAuthentication.mock.calls[0][1].body };
	};
	const run = async (params: Record<string, unknown>) => (await execute(params)).body;

	// Plan 112: a draft has no date in Nadia until it is placed; the node
	// used to send the moment of the call, a draft lost in the past.
	it('sends no date for a draft', async () => {
		const body = await run({ channelId: 'c1', type: 'draft', content: 'Later' });
		expect(body.type).toBe('draft');
		expect(body).not.toHaveProperty('date');
	});

	it('sends the moment of the call for « Now »', async () => {
		const body = await run({ channelId: 'c1', type: 'now', content: 'Live' });
		expect(typeof body.date).toBe('string');
	});

	// Plan 209: on YouTube the API keeps a draft and says where to approve it.
	// The node hands that answer over as it is, whatever fields it has.
	it('returns the answer of a post that waits for an approval as it is', async () => {
		const answer = [
			{
				postId: 'p1',
				integration: 'yt',
				approval: 'PENDING',
				warnings: ['It waits: https://app.usenadia.com/launches?approvals=1'],
			},
		];
		const { items } = await execute({ channelId: 'yt', type: 'now', content: 'Video' }, answer);
		expect(items).toEqual([{ json: answer[0] }]);
	});

	it('says that a YouTube post is a draft to approve in Nadia', () => {
		const find = (name: string) => node.description.properties.find((p) => p.name === name);
		const operation = (
			find('operation')?.options as Array<{ value: string; description: string }>
		).find((o) => o.value === 'createPost');
		expect(operation?.description).toMatch(/YouTube.*draft.*approve in Nadia/);
		expect(find('type')?.description).toMatch(/YouTube.*approve it in Nadia/);
	});

	it('says that the rest of YouTube is in the Nadia app only', () => {
		const operations = node.description.properties.find((p) => p.name === 'operation')
			?.options as Array<{ value: string; description: string }>;
		for (const value of ['getAnalytics', 'getComments', 'replyToComment', 'deletePost']) {
			expect(operations.find((o) => o.value === value)?.description).toMatch(
				/YouTube.*in the Nadia app only/,
			);
		}
	});

	// The user approves in the app: a workflow has nobody at the keyboard.
	it('offers no operation that approves', () => {
		const operations = node.description.properties.find((p) => p.name === 'operation')
			?.options as Array<{ name: string; value: string }>;
		expect(operations.filter((o) => /approv/i.test(o.name + o.value))).toEqual([]);
	});
});

describe('On Error: Continue', () => {
	// n8n's message for a 400 is « Bad request - please check your parameters »:
	// a workflow that goes on after a refused post needs what Nadia answered.
	it('gives the reason Nadia answered with the message, in one field', async () => {
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				({ operation: 'createPost', channelId: 'c1', type: 'now', content: 'Live' })[name] ?? fallback,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication: jest.fn().mockRejectedValue({
					message: 'Request failed with status code 400',
					response: { status: 400, data: { msg: 'privacy_level is required' } },
				}),
			},
			continueOnFail: () => true,
			getNode: () => ({ name: 'Nadia' }),
		};
		const [items] = await node.execute.call(context as never);
		expect(items).toEqual([
			{
				json: { error: expect.stringMatching(/.+: privacy_level is required$/) },
				pairedItem: { item: 0 },
			},
		]);
	});
});

describe('Get Posts', () => {
	const run = async (params: Record<string, unknown>) => {
		const httpRequestWithAuthentication = jest.fn().mockResolvedValue({ posts: [] });
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				name === 'operation' ? 'getPosts' : name in params ? params[name] : fallback,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication,
				returnJsonArray: (data: unknown) =>
					(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
				constructExecutionMetaData: (items: unknown[]) => items,
			},
			continueOnFail: () => false,
			getNode: () => ({ name: 'Nadia' }),
		};
		await node.execute.call(context as never);
		return httpRequestWithAuthentication.mock.calls[0][1].qs;
	};

	// On GET /posts `group` is the publication group (the posts sent together),
	// not the workspace: a workspace id sent there matches nothing.
	it('filters by workspace with `workspace`', async () => {
		const qs = await run({ workspaceId: 'ws-1' });
		expect(qs).toMatchObject({ workspace: 'ws-1' });
		expect(qs).not.toHaveProperty('group');
	});

	it('sends no workspace filter for « All Workspaces »', async () => {
		const qs = await run({ workspaceId: '', postsChannelId: 'chan-1' });
		expect(qs).toMatchObject({ integration: 'chan-1' });
		expect(qs).not.toHaveProperty('workspace');
	});
});

describe('description', () => {
	it('shows the operation label as the subtitle, not its value', () => {
		const subtitle = node.description.subtitle as string;
		const map = JSON.parse(subtitle.slice('={{ '.length, subtitle.indexOf('}[$parameter') + 1));
		expect(map.createPost).toBe('Create a post');
		expect(subtitle).toMatch(/\[\$parameter\["operation"\]\] \}\}$/);
	});
});

describe('getChannelSettingsMapping', () => {
	const makeContext = (settings: unknown, channelId = 'chan-1') => ({
		getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
		getCurrentNodeParameter: jest.fn().mockReturnValue(channelId),
		helpers: {
			httpRequestWithAuthentication: jest.fn().mockResolvedValue({ output: { settings } }),
		},
		getNode: () => ({ name: 'Nadia' }),
	});

	it('turns the provider JSON Schema into resource mapper fields', async () => {
		const context = makeContext({
			type: 'object',
			required: ['privacy_level'],
			properties: {
				privacy_level: { type: 'string', enum: ['PUBLIC', 'PRIVATE'], title: 'Privacy Level' },
				disclose: { type: 'boolean' },
			},
		});

		const { fields } = await node.methods.resourceMapping.getChannelSettingsMapping.call(
			context as never,
		);

		expect(fields).toEqual([
			expect.objectContaining({
				id: 'privacy_level',
				displayName: 'Privacy Level',
				required: true,
				// `options`, not `string`: only that type draws a dropdown in n8n.
				type: 'options',
				options: [
					{ name: 'PUBLIC', value: 'PUBLIC' },
					{ name: 'PRIVATE', value: 'PRIVATE' },
				],
			}),
			expect.objectContaining({ id: 'disclose', required: false, type: 'boolean' }),
		]);
		// A property with no `title` in the schema still gets a usable label.
		expect(fields.find((f) => f.id === 'disclose')?.displayName).toBe('disclose');
	});

	// Post defaults of the channel: what they give is neither mandatory nor
	// shown, so nothing left untouched wins over them.
	it('hides the settings the channel has a default for', async () => {
		const context = makeContext({
			required: ['privacy_level', 'content_posting_method'],
			properties: {
				privacy_level: { type: 'string', enum: ['PUBLIC'] },
				comment: { type: 'boolean' },
				content_posting_method: { type: 'string' },
			},
		});
		const http = context.helpers.httpRequestWithAuthentication;
		const schema = await http();
		http.mockClear();
		http.mockImplementation(async (_: string, { url }: { url: string }) =>
			url.endsWith('/integrations/chan-1/defaults')
				? { defaults: { privacy_level: 'PUBLIC', comment: true, hashtags: ['a'] } }
				: schema,
		);
		const { fields } = await node.methods.resourceMapping.getChannelSettingsMapping.call(
			context as never,
		);
		expect(fields.map((f) => [f.id, f.required, f.removed])).toEqual([
			['privacy_level', false, true],
			['comment', false, true],
			['content_posting_method', true, false],
		]);
	});

	it('shows every setting when the defaults cannot be read', async () => {
		const context = makeContext({ required: ['a'], properties: { a: { type: 'string' } } });
		const http = context.helpers.httpRequestWithAuthentication;
		const schema = await http();
		http.mockImplementation(async (_: string, { url }: { url: string }) => {
			if (url.endsWith('/defaults')) throw new Error('403');
			return schema;
		});
		const { fields } = await node.methods.resourceMapping.getChannelSettingsMapping.call(
			context as never,
		);
		expect(fields).toEqual([expect.objectContaining({ id: 'a', required: true, removed: false })]);
	});

	// Providers with nothing to configure answer with a sentence, not a schema.
	it('returns no field when the provider needs no settings', async () => {
		const context = makeContext('No additional settings required');
		const { fields } = await node.methods.resourceMapping.getChannelSettingsMapping.call(
			context as never,
		);
		expect(fields).toEqual([]);
	});

	it('returns no field before a channel is picked', async () => {
		const context = makeContext({}, '');
		const { fields } = await node.methods.resourceMapping.getChannelSettingsMapping.call(
			context as never,
		);
		expect(fields).toEqual([]);
	});
});

describe('NadiaApi credential', () => {
	const credential = new NadiaApi();

	it('sends the key raw, not as a Bearer token', () => {
		expect(credential.authenticate.properties.headers).toEqual({
			Authorization: '={{$credentials.apiKey}}',
		});
	});

	it('defaults the host to the hosted app, with the /api suffix', () => {
		const host = credential.properties.find((p) => p.name === 'host');
		expect(host?.default).toBe('https://app.usenadia.com/api');
		expect(host?.required).toBe(true);
	});

	it('tests the credential against a real endpoint', () => {
		expect(credential.test.request.url).toBe('/public/v1/is-connected');
	});

	// n8n renders credential descriptions as HTML, not Markdown.
	it('uses HTML links in descriptions', () => {
		for (const property of credential.properties) {
			expect(property.description).not.toMatch(/\[.+\]\(.+\)/);
		}
	});
});

describe('content board operations', () => {
	const run = async (operation: string, params: Record<string, unknown>, response: unknown) => {
		const httpRequestWithAuthentication = jest.fn().mockResolvedValue(response);
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				name === 'operation' ? operation : name in params ? params[name] : fallback,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication,
				returnJsonArray: (data: unknown) =>
					(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
				constructExecutionMetaData: (items: unknown[]) => items,
			},
			continueOnFail: () => false,
			getNode: () => ({ name: 'Nadia' }),
		};
		const [out] = await node.execute.call(context as never);
		return { out, request: httpRequestWithAuthentication.mock.calls[0][1] };
	};

	it('creates a card with only the fields that were filled', async () => {
		const { request } = await run(
			'createContent',
			{ cardTitle: 'Malta', stage: 'IDEA', cardFields: { hook: 'Accroche', script: '' } },
			{ id: 'k1' },
		);

		expect(request.method).toBe('POST');
		expect(request.url).toBe('https://h/api/public/v1/contents');
		expect(request.body).toEqual({ title: 'Malta', stage: 'IDEA', hook: 'Accroche' });
	});

	it('moves a card with its column', async () => {
		const { request } = await run('moveContent', { cardId: 'k1', stage: 'SCRIPT' }, { id: 'k1' });

		expect(request.method).toBe('PUT');
		expect(request.url).toBe('https://h/api/public/v1/contents/k1/move');
		expect(request.body).toEqual({ stage: 'SCRIPT' });
	});

	it('filters the cards by column', async () => {
		const { out } = await run('getContents', { stageFilter: 'SCRIPT' }, [
			{ id: 'a', stage: 'IDEA' },
			{ id: 'b', stage: 'SCRIPT' },
		]);

		expect(out.map((item) => item.json.id)).toEqual(['b']);
	});
});

describe('comments and private messages', () => {
	const run = async (
		operation: string,
		params: Record<string, unknown>,
		response: unknown = {},
	) => {
		const httpRequestWithAuthentication = jest.fn().mockResolvedValue(response);
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				name === 'operation' ? operation : name in params ? params[name] : fallback,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication,
				returnJsonArray: (data: unknown) =>
					(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
				constructExecutionMetaData: (items: unknown[]) => items,
			},
			continueOnFail: () => false,
			getNode: () => ({ name: 'Nadia', typeVersion: 2 }),
		};
		const error = await node.execute.call(context as never).then(
			([out]) => ({ out }),
			(e: Error) => ({ e }),
		);
		return { ...error, request: httpRequestWithAuthentication.mock.calls[0]?.[1] } as {
			out: Array<{ json: Record<string, unknown> }>;
			e?: Error;
			request: { method: string; url: string; body?: unknown; qs?: unknown };
		};
	};

	it('reads the comments of a post, one item each', async () => {
		const { out, request } = await run('getComments', { channelId: 'ig1', mediaId: '1800' }, [
			{ id: 'c1', text: 'LINK' },
			{ id: 'c2', text: 'Price?' },
		]);
		expect(request).toMatchObject({
			method: 'GET',
			url: 'https://h/api/public/v1/inbox/comments/ig1/1800',
		});
		expect(out.map((item) => item.json.id)).toEqual(['c1', 'c2']);
	});

	it('replies under a comment, the channel in the body', async () => {
		const { out, request } = await run(
			'replyToComment',
			{ channelId: 'ig1', commentId: '1789', replyText: 'Thanks!' },
			{ id: 'r1' },
		);
		expect(request).toMatchObject({
			method: 'POST',
			url: 'https://h/api/public/v1/inbox/comments/1789/reply',
			body: { integrationId: 'ig1', message: 'Thanks!' },
		});
		expect(out[0].json).toEqual({ id: 'r1' });
	});

	// A Bluesky comment is an at:// address, a LinkedIn one a URN.
	it('escapes an ID that holds slashes', async () => {
		const { request } = await run('replyToComment', {
			channelId: 'b1',
			commentId: 'at://did:plc:x/app.bsky.feed.post/3k',
			replyText: 'Hi',
		});
		expect(request.url).toBe(
			'https://h/api/public/v1/inbox/comments/at%3A%2F%2Fdid%3Aplc%3Ax%2Fapp.bsky.feed.post%2F3k/reply',
		);
	});

	it('reads a conversation, with a page size and a cursor only when given', async () => {
		const plain = await run('getConversation', { channelId: 'ig1', conversationId: 'u42' });
		expect(plain.request).toMatchObject({
			method: 'GET',
			url: 'https://h/api/public/v1/inbox/ig1/u42',
		});
		expect(plain.request).not.toHaveProperty('qs');

		const paged = await run('getConversation', {
			channelId: 'ig1',
			conversationId: 'u42',
			conversationOptions: { messageCount: 10, before: 'cur' },
		});
		expect(paged.request.qs).toEqual({ limit: 10, before: 'cur' });
	});

	it('sends a message with only the options that were filled', async () => {
		const plain = await run('sendMessage', {
			channelId: 'ig1',
			recipientId: 'u42',
			messageText: 'Hi',
			messageFields: { linkUrl: '', replyTo: '' },
		});
		expect(plain.request).toMatchObject({
			method: 'POST',
			url: 'https://h/api/public/v1/inbox/ig1/send',
		});
		expect(plain.request.body).toEqual({ recipientId: 'u42', text: 'Hi' });

		const link = await run('sendMessage', {
			channelId: 'ig1',
			recipientId: 'u42',
			messageText: 'The menu',
			messageFields: { linkUrl: 'https://e.com', linkButtonText: 'See', replyTo: 'm1' },
		});
		expect(link.request.body).toEqual({
			recipientId: 'u42',
			text: 'The menu',
			linkUrl: 'https://e.com',
			linkButtonText: 'See',
			replyTo: 'm1',
		});
	});

	// The conversationId of a DM Received event can be null: an empty path
	// segment would call another route.
	it('refuses an empty ID and calls nothing', async () => {
		const conversation = await run('getConversation', { channelId: 'ig1', conversationId: null });
		expect(conversation.e?.message).toBe('Conversation ID is empty');
		expect(conversation.request).toBeUndefined();
		const comment = await run('replyToComment', {
			channelId: 'ig1',
			commentId: ' ',
			replyText: 'x',
		});
		expect(comment.e?.message).toBe('Comment ID is empty');
		expect(comment.request).toBeUndefined();
	});
});

describe('Delete Post: an action that waits for a yes (428)', () => {
	const confirmation = (token: string) => ({
		needsConfirmation: true,
		preview: { action: 'post.delete', request: 'DELETE /public/v1/posts/p1' },
		confirmationToken: token,
		errors: 'Nothing was done: this action waits for a yes.',
	});

	const run = async (params: Record<string, unknown>, ...answers: Array<[number, unknown]>) => {
		const httpRequestWithAuthentication = jest.fn();
		for (const [statusCode, body] of answers) {
			httpRequestWithAuthentication.mockImplementationOnce(
				async (_c: string, req: { returnFullResponse?: boolean }) =>
					req.returnFullResponse ? { statusCode, body, headers: {} } : body,
			);
		}
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				name === 'operation' ? 'deletePost' : name in params ? params[name] : fallback,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication,
				returnJsonArray: (data: unknown) =>
					(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
				constructExecutionMetaData: (items: unknown[]) => items,
			},
			continueOnFail: () => false,
			getNode: () => ({ name: 'Nadia' }),
		};
		const [out] = await node.execute.call(context as never);
		return { out, requests: httpRequestWithAuthentication.mock.calls.map((c) => c[1]) };
	};

	it('offers the option on Delete Post, the preview by default', () => {
		const option = node.description.properties.find((p) => p.name === 'confirmation');
		expect(option?.default).toBe('preview');
		expect(option?.displayOptions?.show?.operation).toEqual(['deletePost']);
	});

	it('by default, the 428 comes out as a readable item and nothing is sent again', async () => {
		const { out, requests } = await run({ postId: 'p1' }, [428, confirmation('tok-1')]);
		expect(requests).toHaveLength(1);
		expect(out[0].json).toEqual({
			needsConfirmation: true,
			done: false,
			preview: { action: 'post.delete', request: 'DELETE /public/v1/posts/p1' },
			confirmationToken: 'tok-1',
			message: 'Nothing was done: this action waits for a yes.',
		});
	});

	it('« Confirm Automatically » sends the same request again with the token, once', async () => {
		const { out, requests } = await run(
			{ postId: 'p1', confirmation: 'auto' },
			[428, confirmation('tok-2')],
			[200, { id: 'p1', posts: [] }],
		);
		expect(requests).toHaveLength(2);
		expect(requests[1]).toMatchObject({
			method: 'DELETE',
			url: 'https://h/api/public/v1/posts/p1',
			qs: { confirmationToken: 'tok-2' },
		});
		expect(out[0].json).toEqual({ id: 'p1', posts: [] });
	});

	it('« Use a Confirmation Token » sends it with the first request', async () => {
		const { requests } = await run(
			{ postId: 'p1', confirmation: 'token', confirmationToken: ' tok-3 ' },
			[200, { id: 'p1' }],
		);
		expect(requests[0].qs).toEqual({ confirmationToken: 'tok-3' });
	});

	it('« Delete on the Network Too » asks for the deletion on the network, off by default', async () => {
		const on = await run({ postId: 'p1', deleteOnPlatform: true }, [200, { id: 'p1' }]);
		expect(on.requests[0].qs).toEqual({ deleteOnPlatform: 'true' });
		const off = await run({ postId: 'p1' }, [200, { id: 'p1' }]);
		expect(off.requests[0].qs ?? {}).toEqual({});
	});

	it('another refusal still fails the node', async () => {
		await expect(run({ postId: 'p1' }, [404, { msg: 'Post not found' }])).rejects.toThrow(
			/Post not found/,
		);
	});
});

// The review of 0.5.0: a field outside a collection is one the user must fill.
describe('version 2: optional fields live in collections', () => {
	const isV2 = (p: { displayOptions?: { show?: Record<string, unknown> } }) =>
		JSON.stringify(p.displayOptions?.show?.['@version'] ?? '') !== '[1]';

	it('marks every top-level field of version 2 required, apart from collections', () => {
		const loose = node.description.properties
			.filter(isV2)
			.filter((p) => !['collection', 'fixedCollection'].includes(p.type))
			.filter((p) => p.name !== 'operation' && p.required !== true)
			.map((p) => p.name);
		expect(loose).toEqual([]);
	});

	it('has no JSON field in version 2', () => {
		const json = node.description.properties.filter(isV2).filter((p) => p.type === 'json');
		expect(json).toEqual([]);
	});

	const run = async (
		operation: string,
		params: Record<string, unknown>,
		item: Record<string, unknown> = {},
		typeVersion = 2,
	) => {
		const httpRequestWithAuthentication = jest.fn().mockResolvedValue({ posts: [] });
		const context = {
			getInputData: () => [{ json: item }],
			getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
				name === 'operation' ? operation : name in params ? params[name] : fallback,
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: {
				httpRequestWithAuthentication,
				returnJsonArray: (data: unknown) =>
					(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
				constructExecutionMetaData: (items: unknown[]) => items,
			},
			continueOnFail: () => false,
			getNode: () => ({ name: 'Nadia', typeVersion }),
		};
		await node.execute.call(context as never);
		return httpRequestWithAuthentication.mock.calls[0][1];
	};
	const post = { channelId: 'c1', type: 'draft', content: 'Hi' };
	const image = (body: { posts: Array<{ value: Array<{ image: unknown }> }> }) =>
		body.posts[0].value[0].image;

	it('attaches the files listed under Additional Fields', async () => {
		const { body } = await run('createPost', {
			...post,
			additionalFields: { media: { file: [{ id: 'm1', path: 'https://cdn/a.png' }] } },
		});
		expect(image(body)).toEqual([{ id: 'm1', path: 'https://cdn/a.png' }]);
	});

	it('adds the media of the input field after the listed ones', async () => {
		const { body } = await run(
			'createPost',
			{
				...post,
				additionalFields: {
					media: { file: [{ id: 'm1', path: 'p1' }] },
					mediaField: 'files',
				},
			},
			{ files: [{ id: 'm2', path: 'p2' }] },
		);
		expect(image(body)).toEqual([
			{ id: 'm1', path: 'p1' },
			{ id: 'm2', path: 'p2' },
		]);
	});

	it('refuses a media input field the item does not have', async () => {
		await expect(
			run('createPost', { ...post, additionalFields: { mediaField: 'files' } }),
		).rejects.toThrow('no field "files"');
	});

	it('refuses a listed file without its path', async () => {
		await expect(
			run('createPost', {
				...post,
				additionalFields: { media: { file: [{ id: 'm1', path: '' }] } },
			}),
		).rejects.toThrow('missing `path`');
	});

	it('sends a post without media when none is given', async () => {
		const { body } = await run('createPost', { ...post, additionalFields: {} });
		expect(image(body)).toEqual([]);
	});

	it('sends only the settings filled, so the channel’s defaults give the rest', async () => {
		const { body } = await run('createPost', {
			...post,
			additionalFields: {},
			settings: {
				value: { title: null, comment: false, duet: false, privacy_level: 'SELF_ONLY' },
				schema: [
					{ id: 'comment', removed: false },
					{ id: 'duet', removed: true },
				],
			},
		});
		expect(body.posts[0].settings).toEqual({ comment: false, privacy_level: 'SELF_ONLY' });
	});

	it('still reads the JSON Media field of a version 1 node', async () => {
		const { body } = await run(
			'createPost',
			{ ...post, media: '[{"id":"m1","path":"p1"}]', additionalFields: { mediaField: 'ignored' } },
			{},
			1,
		);
		expect(image(body)).toEqual([{ id: 'm1', path: 'p1' }]);
	});

	it('reads the filters of Get Posts from the collection', async () => {
		const { qs } = await run('getPosts', {
			filters: { channelId: 'c1', workspaceId: 'w1', startDate: '2026-12-01T00:00:00.000Z' },
		});
		expect(qs).toMatchObject({
			integration: 'c1',
			workspace: 'w1',
			startDate: '2026-12-01T00:00:00.000Z',
		});
		expect(typeof qs.endDate).toBe('string');
	});

	it('sends no workspace for « All Workspaces »', async () => {
		const { qs } = await run('getPosts', { filters: { workspaceId: 'all' } });
		expect(qs).not.toHaveProperty('workspace');
	});

	it('offers « All Workspaces » under the default of the version 2 field', async () => {
		const context = {
			getCredentials: jest.fn().mockResolvedValue({ apiKey: 'k', host: 'https://h/api' }),
			helpers: { httpRequestWithAuthentication: jest.fn().mockResolvedValue([]) },
			getNode: () => ({ name: 'Nadia', typeVersion: 2 }),
		};
		const options = await node.methods.loadOptions.getWorkspaces.call(context as never);
		expect(options).toEqual([{ name: 'All Workspaces', value: 'all' }]);
		const field = node.description.properties.find(
			(p) => p.name === 'workspaceId' && p.required === true,
		);
		expect(field?.default).toBe('all');
	});
});
