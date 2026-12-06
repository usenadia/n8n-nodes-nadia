import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
	ResourceMapperField,
	ResourceMapperFields,
	ResourceMapperTypeOptions,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	defaultDateRange,
	jsonSchemaTypeToFieldType,
	nadiaApiRequest,
	nadiaConfirmableRequest,
	parseMedia,
	toPostHtml,
	toStringArray,
	type ConfirmationMode,
	type NadiaChannel,
	type NadiaWorkspace,
} from './GenericFunctions';
import { uploadBinary, uploadFromUrl } from './Upload';

const POST_OPS = ['createPost'];

// The operations whose route can wait for a yes (Settings › API & MCP).
const CONFIRMABLE_OPS = ['deletePost'];

// The content board (docs/roadmap/20-content-os.md): one card per video.
const STAGE_OPTIONS = [
	{ name: 'Idea', value: 'IDEA' },
	{ name: 'Script', value: 'SCRIPT' },
	{ name: 'Approved', value: 'VALIDATED' },
	{ name: 'To Shoot', value: 'TO_SHOOT' },
	{ name: 'To Edit', value: 'TO_EDIT' },
	{ name: 'To Schedule', value: 'TO_SCHEDULE' },
	{ name: 'Published', value: 'PUBLISHED' },
];

// One list for the dropdown and for the subtitle, so the canvas shows « Create a
// post » and not the raw value.
const OPERATION_OPTIONS = [
	{
		name: 'Create Card',
		value: 'createContent',
		description: 'Add a video idea to the content board',
		action: 'Create a card',
	},
	{
		name: 'Create Post',
		value: 'createPost',
		description: 'Schedule, draft or immediately publish a post on one channel',
		action: 'Create a post',
	},
	{
		name: 'Delete Post',
		value: 'deletePost',
		description: 'Delete a post by ID',
		action: 'Delete a post',
	},
	{
		name: 'Find Free Slot',
		value: 'findFreeSlot',
		description: 'Get the next free slot in a channel posting schedule',
		action: 'Find a free slot',
	},
	{
		name: 'Get Analytics',
		value: 'getAnalytics',
		description: 'Get the live analytics of one channel',
		action: 'Get analytics',
	},
	{
		name: 'Get Cards',
		value: 'getContents',
		description: 'Get the cards of the content board',
		action: 'Get many cards',
	},
	{
		name: 'Get Channel Settings',
		value: 'getChannelSettings',
		description: 'Get the rules, max length and required settings of a channel provider',
		action: 'Get channel settings',
	},
	{
		name: 'Get Channels',
		value: 'getChannels',
		description: 'Get the list of connected channels',
		action: 'Get many channels',
	},
	{
		name: 'Get Posts',
		value: 'getPosts',
		description: 'Get the posts of a date range',
		action: 'Get many posts',
	},
	{
		name: 'Get Workspaces',
		value: 'getWorkspaces',
		description: 'Get the list of workspaces (folders of channels)',
		action: 'Get many workspaces',
	},
	{
		name: 'Move Card',
		value: 'moveContent',
		description: 'Move a card to another column of the content board',
		action: 'Move a card',
	},
	{
		name: 'Update Card',
		value: 'updateContent',
		description: 'Change the title, hook, script or notes of a card',
		action: 'Update a card',
	},
	{
		name: 'Upload File',
		value: 'uploadFile',
		description: 'Upload a binary file from a previous node',
		action: 'Upload a file',
	},
	{
		name: 'Upload File From URL',
		value: 'uploadFromUrl',
		description: 'Let Nadia fetch a file from a public URL',
		action: 'Upload a file from a URL',
	},
];

const SUBTITLE = `={{ ${JSON.stringify(
	Object.fromEntries(OPERATION_OPTIONS.map((option) => [option.value, option.action])),
)}[$parameter["operation"]] }}`;

export class Nadia implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Nadia',
		name: 'nadia',
		icon: 'file:nadia.svg',
		group: ['output'],
		version: 1,
		subtitle: SUBTITLE,
		description:
			'Schedule social posts, upload media, read analytics and fill the content board with Nadia',
		usableAsTool: true,
		defaults: {
			name: 'Nadia',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'nadiaApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: OPERATION_OPTIONS,
				default: 'createPost',
			},

			// ──────────────────────────────────────────────────────────────
			// Channel / workspace selection
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Workspace Name or ID',
				name: 'workspaceId',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getWorkspaces',
				},
				default: '',
				description:
					'Narrow the channel list to one workspace. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: {
					show: {
						operation: [...POST_OPS, 'getPosts'],
					},
				},
			},
			{
				displayName: 'Channel Name or ID',
				name: 'channelId',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getChannels',
					loadOptionsDependsOn: ['workspaceId'],
				},
				required: true,
				default: '',
				description:
					'The channel to post on. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: {
					show: {
						operation: [...POST_OPS, 'findFreeSlot', 'getAnalytics', 'getChannelSettings'],
					},
				},
			},

			// ──────────────────────────────────────────────────────────────
			// Create Post
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Type',
				name: 'type',
				type: 'options',
				options: [
					{ name: 'Schedule', value: 'schedule', description: 'Publish at the given date' },
					{ name: 'Now', value: 'now', description: 'Publish as soon as possible' },
					{ name: 'Draft', value: 'draft', description: 'Save without publishing' },
				],
				default: 'schedule',
				description: 'Whether to schedule the post, publish it now, or keep it as a draft',
				displayOptions: {
					show: { operation: POST_OPS },
				},
			},
			{
				displayName: 'Use Next Free Slot',
				name: 'useFreeSlot',
				type: 'boolean',
				default: false,
				description:
					'Whether to ask Nadia for the next free slot of that channel instead of giving a date',
				displayOptions: {
					show: { operation: POST_OPS, type: ['schedule'] },
				},
			},
			{
				displayName: 'Date',
				name: 'date',
				type: 'dateTime',
				default: '',
				required: true,
				description: 'When to publish the post',
				displayOptions: {
					show: { operation: POST_OPS, type: ['schedule'], useFreeSlot: [false] },
				},
			},
			{
				displayName: 'Content',
				name: 'content',
				type: 'string',
				typeOptions: { rows: 5 },
				default: '',
				required: true,
				description:
					'The post text. Plain text is wrapped in paragraphs; HTML is passed through and sanitized server-side.',
				displayOptions: {
					show: { operation: POST_OPS },
				},
			},
			{
				displayName: 'Media',
				name: 'media',
				type: 'json',
				default: '',
				description:
					'Media to attach, as returned by an Upload operation. Both `ID` and `path` are required on each entry.',
				displayOptions: {
					show: { operation: POST_OPS },
				},
			},
			{
				displayName: 'Channel Settings',
				name: 'settings',
				type: 'resourceMapper',
				noDataExpression: true,
				default: {
					mappingMode: 'defineBelow',
					value: null,
				},
				required: true,
				typeOptions: {
					loadOptionsDependsOn: ['channelId'],
					resourceMapper: {
						resourceMapperMethod: 'getChannelSettingsMapping',
						mode: 'add',
						fieldWords: { singular: 'setting', plural: 'settings' },
						addAllFields: true,
						multiKeyMatch: false,
						// Settings come from the channel, never from the input items.
						supportAutoMap: false,
						// Reopening the node re-reads the schema and replaces it when the
						// channel changed (versions without the key ignore it).
						refreshStaleSchemaOnOpen: true,
					} as ResourceMapperTypeOptions,
				},
				description:
					'Provider-specific settings, read live from the channel. TikTok for instance requires eight of them.',
				displayOptions: {
					show: { operation: POST_OPS },
				},
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: { operation: POST_OPS },
				},
				options: [
					{
						displayName: 'Group',
						name: 'group',
						type: 'string',
						default: '',
						description: 'The group of existing posts to replace: the posts of that group are deleted and this one takes their place. Leave empty for a new post.',
					},
					{
						displayName: 'Shorten Links',
						name: 'shortLink',
						type: 'boolean',
						default: false,
						description: 'Whether to shorten the links of the text. Nothing is shortened today: the links are published as written.',
					},
					{
						displayName: 'Tags',
						name: 'tags',
						type: 'string',
						default: '',
						description: 'Comma-separated tag labels to attach to the post',
					},
				],
			},

			// ──────────────────────────────────────────────────────────────
			// Get Posts
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Start Date',
				name: 'startDate',
				type: 'dateTime',
				default: '',
				description: 'Beginning of the window. Defaults to 30 days ago when left empty.',
				displayOptions: {
					show: { operation: ['getPosts'] },
				},
			},
			{
				displayName: 'End Date',
				name: 'endDate',
				type: 'dateTime',
				default: '',
				description: 'End of the window. Defaults to now when left empty.',
				displayOptions: {
					show: { operation: ['getPosts'] },
				},
			},
			{
				displayName: 'Channel Name or ID',
				name: 'postsChannelId',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getChannels',
					loadOptionsDependsOn: ['workspaceId'],
				},
				default: '',
				description:
					'Only return posts of this channel. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: {
					show: { operation: ['getPosts'] },
				},
			},

			// ──────────────────────────────────────────────────────────────
			// Delete Post
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Post ID',
				name: 'postId',
				type: 'string',
				default: '',
				required: true,
				description: 'ID of the post to delete',
				displayOptions: {
					show: { operation: ['deletePost'] },
				},
			},
			{
				displayName: 'Confirmation',
				name: 'confirmation',
				type: 'options',
				options: [
					{
						name: 'Return the Preview',
						value: 'preview',
						description:
							'If Nadia waits for a yes, nothing is done: the output is the preview and its confirmation token',
					},
					{
						name: 'Confirm Automatically',
						value: 'auto',
						description:
							'If Nadia waits for a yes, the same request is sent again at once with its token: the action runs',
					},
					{
						name: 'Use a Confirmation Token',
						value: 'token',
						description: 'Send the token of an earlier preview: the action runs',
					},
				],
				default: 'preview',
				description:
					'In Nadia, Settings › API & MCP, an action can wait for a yes (by default, every deletion does). See https://usenadia.com/docs/public-api/confirmations.',
				displayOptions: {
					show: { operation: CONFIRMABLE_OPS },
				},
			},
			{
				displayName: 'Confirmation Token',
				name: 'confirmationToken',
				type: 'string',
				typeOptions: { password: true },
				default: '',
				required: true,
				description:
					'The confirmationToken of an earlier preview, for the same request. Single use, valid 15 minutes.',
				displayOptions: {
					show: { operation: CONFIRMABLE_OPS, confirmation: ['token'] },
				},
			},

			// ──────────────────────────────────────────────────────────────
			// Upload
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Input Binary Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				required: true,
				hint: 'The name of the input binary field containing the file to upload',
				displayOptions: {
					show: { operation: ['uploadFile'] },
				},
			},
			{
				displayName: 'File URL',
				name: 'fileUrl',
				type: 'string',
				default: '',
				required: true,
				description: 'Public URL of the file Nadia should fetch and store',
				displayOptions: {
					show: { operation: ['uploadFromUrl'] },
				},
			},

			// ──────────────────────────────────────────────────────────────
			// Content board
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Title',
				name: 'cardTitle',
				type: 'string',
				default: '',
				required: true,
				description: 'Short title of the video',
				displayOptions: {
					show: { operation: ['createContent'] },
				},
			},
			{
				displayName: 'Card ID',
				name: 'cardId',
				type: 'string',
				default: '',
				required: true,
				description: 'ID of the card, as returned by Create Card or Get Cards',
				displayOptions: {
					show: { operation: ['moveContent', 'updateContent'] },
				},
			},
			{
				displayName: 'Column',
				name: 'stage',
				type: 'options',
				options: STAGE_OPTIONS,
				default: 'IDEA',
				description: 'Column of the board the card goes to',
				displayOptions: {
					show: { operation: ['createContent', 'moveContent'] },
				},
			},
			{
				displayName: 'Column',
				name: 'stageFilter',
				type: 'options',
				options: [{ name: 'All', value: '' }, ...STAGE_OPTIONS],
				default: '',
				description: 'Only return the cards of this column',
				displayOptions: {
					show: { operation: ['getContents'] },
				},
			},
			{
				displayName: 'Card Fields',
				name: 'cardFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: { operation: ['createContent', 'updateContent'] },
				},
				options: [
					{
						displayName: 'Hook',
						name: 'hook',
						type: 'string',
						typeOptions: { rows: 2 },
						default: '',
						description: 'The first seconds of the video, what stops the scroll',
					},
					{
						displayName: 'Notes',
						name: 'notes',
						type: 'string',
						typeOptions: { rows: 3 },
						default: '',
					},
					{
						displayName: 'Planned Date',
						name: 'plannedAt',
						type: 'dateTime',
						default: '',
						description: 'When the video should go out',
					},
					{
						displayName: 'Script',
						name: 'script',
						type: 'string',
						typeOptions: { rows: 5 },
						default: '',
					},
					{
						displayName: 'Target Channel Names or IDs',
						name: 'integrationIds',
						type: 'multiOptions',
						typeOptions: {
							loadOptionsMethod: 'getChannels',
						},
						default: [],
						description:
							'Channels the video is meant for. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Title',
						name: 'title',
						type: 'string',
						default: '',
						description: 'New title of the card (Update Card only)',
					},
				],
			},

			// ──────────────────────────────────────────────────────────────
			// Analytics
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Days',
				name: 'days',
				type: 'number',
				default: 30,
				description: 'How many days of analytics to ask for',
				displayOptions: {
					show: { operation: ['getAnalytics'] },
				},
			},
		],
	};

	methods = {
		loadOptions: {
			async getChannels(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const workspaceId = this.getCurrentNodeParameter('workspaceId') as string;
				const channels: NadiaChannel[] = await nadiaApiRequest.call(
					this,
					'GET',
					'/integrations',
					undefined,
					workspaceId ? { workspace: workspaceId } : undefined,
				);

				return (channels || [])
					.filter((channel) => !channel.disabled)
					.map((channel) => ({
						name: channel.workspace
							? `${channel.name} (${channel.identifier}) — ${channel.workspace.name}`
							: `${channel.name} (${channel.identifier})`,
						value: channel.id,
					}));
			},

			async getWorkspaces(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const workspaces: NadiaWorkspace[] = await nadiaApiRequest.call(this, 'GET', '/workspaces');
				// The field is optional and defaults to '': without an entry of that
				// value n8n flags the empty default as « not supported ».
				return [
					{ name: 'All Workspaces', value: '' },
					...(workspaces || []).map((workspace) => ({ name: workspace.name, value: workspace.id })),
				];
			},
		},

		resourceMapping: {
			async getChannelSettingsMapping(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
				const channelId = this.getCurrentNodeParameter('channelId') as string;
				if (!channelId) {
					return { fields: [] };
				}

				const response = await nadiaApiRequest.call(
					this,
					'GET',
					`/integration-settings/${channelId}`,
				);

				const schema = response?.output?.settings;
				// A provider with nothing to configure answers with a sentence,
				// not a schema.
				if (!schema || typeof schema === 'string' || !schema.properties) {
					return { fields: [] };
				}

				const required: string[] = Array.isArray(schema.required) ? schema.required : [];

				const fields: ResourceMapperField[] = Object.entries(
					schema.properties as Record<string, IDataObject>,
				).map(([key, definition]) => ({
					id: key,
					displayName: String(definition?.title || key),
					required: required.includes(key),
					defaultMatch: false,
					display: true,
					canBeUsedToMatch: false,
					// n8n draws a dropdown only for `options` fields; a string field
					// with `options` stays a free text box.
					...(Array.isArray(definition?.enum)
						? {
								type: 'options' as const,
								options: definition.enum.map((v: unknown) => ({
									name: String(v),
									value: v as string,
								})),
							}
						: { type: jsonSchemaTypeToFieldType(definition || {}) }),
				}));

				return { fields };
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				let responseData: IDataObject | IDataObject[] = {};

				if (operation === 'createContent') {
					const stage = this.getNodeParameter('stage', i, 'IDEA') as string;
					responseData = await nadiaApiRequest.call(this, 'POST', '/contents', {
						...cardFields.call(this, i),
						title: this.getNodeParameter('cardTitle', i) as string,
						stage,
					});
				} else if (operation === 'getContents') {
					const stage = this.getNodeParameter('stageFilter', i, '') as string;
					const cards: IDataObject[] = await nadiaApiRequest.call(this, 'GET', '/contents');
					responseData = (cards || []).filter((card) => !stage || card.stage === stage);
				} else if (operation === 'moveContent') {
					const cardId = this.getNodeParameter('cardId', i) as string;
					responseData = await nadiaApiRequest.call(this, 'PUT', `/contents/${cardId}/move`, {
						stage: this.getNodeParameter('stage', i) as string,
					});
				} else if (operation === 'updateContent') {
					const cardId = this.getNodeParameter('cardId', i) as string;
					responseData = await nadiaApiRequest.call(
						this,
						'PUT',
						`/contents/${cardId}`,
						cardFields.call(this, i),
					);
				} else if (operation === 'createPost') {
					responseData = await createPost.call(this, i);
				} else if (operation === 'deletePost') {
					const postId = this.getNodeParameter('postId', i) as string;
					responseData = await nadiaConfirmableRequest.call(this, 'DELETE', `/posts/${postId}`, {
						...confirmation.call(this, i),
						itemIndex: i,
					});
				} else if (operation === 'findFreeSlot') {
					const channelId = this.getNodeParameter('channelId', i) as string;
					responseData = await nadiaApiRequest.call(this, 'GET', `/find-slot/${channelId}`);
				} else if (operation === 'getAnalytics') {
					const channelId = this.getNodeParameter('channelId', i) as string;
					const days = this.getNodeParameter('days', i, 30) as number;
					responseData = await nadiaApiRequest.call(
						this,
						'GET',
						`/analytics/${channelId}`,
						undefined,
						{ date: days },
					);
				} else if (operation === 'getChannels') {
					responseData = await nadiaApiRequest.call(this, 'GET', '/integrations');
				} else if (operation === 'getChannelSettings') {
					const channelId = this.getNodeParameter('channelId', i) as string;
					const settings = await nadiaApiRequest.call(
						this,
						'GET',
						`/integration-settings/${channelId}`,
					);
					responseData = settings?.output ?? settings;
				} else if (operation === 'getPosts') {
					const fallback = defaultDateRange(30);
					const startDate =
						(this.getNodeParameter('startDate', i, '') as string) || fallback.startDate;
					const endDate = (this.getNodeParameter('endDate', i, '') as string) || fallback.endDate;
					const channelId = this.getNodeParameter('postsChannelId', i, '') as string;
					const workspaceId = this.getNodeParameter('workspaceId', i, '') as string;

					const response = await nadiaApiRequest.call(this, 'GET', '/posts', undefined, {
						startDate,
						endDate,
						...(channelId ? { integration: channelId } : {}),
						// `group` on this route is the publication group (the posts sent
						// together), not the workspace: the workspace goes in `workspace`.
						...(workspaceId ? { workspace: workspaceId } : {}),
					});
					responseData = response?.posts ?? response;
				} else if (operation === 'getWorkspaces') {
					responseData = await nadiaApiRequest.call(this, 'GET', '/workspaces');
				} else if (operation === 'uploadFile') {
					responseData = await uploadFile.call(this, i);
				} else if (operation === 'uploadFromUrl') {
					const fileUrl = this.getNodeParameter('fileUrl', i) as string;
					responseData = await uploadFromUrl.call(this, i, fileUrl);
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation: ${operation}`, {
						itemIndex: i,
					});
				}

				returnData.push(
					...this.helpers.constructExecutionMetaData(
						this.helpers.returnJsonArray(responseData as IDataObject),
						{ itemData: { item: i } },
					),
				);
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				// Both constructors hand back an error that is already theirs, so an API
				// error keeps its HTTP context; a plain Error from a validation helper
				// (parseMedia…) gains the node and the item.
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}

// The fields of the collection that were actually filled, as the API names
// them. An empty collection sends nothing, so an update leaves the card as is.
/** The Confirmation option of an item: how a `428` is handled. */
function confirmation(
	this: IExecuteFunctions,
	i: number,
): { mode: ConfirmationMode; token?: string } {
	const mode = this.getNodeParameter('confirmation', i, 'preview') as ConfirmationMode;
	return mode === 'token'
		? { mode, token: (this.getNodeParameter('confirmationToken', i, '') as string).trim() }
		: { mode };
}

function cardFields(this: IExecuteFunctions, i: number): IDataObject {
	const fields = this.getNodeParameter('cardFields', i, {}) as IDataObject;
	const body: IDataObject = {};

	for (const key of ['title', 'hook', 'script', 'notes'] as const) {
		if (typeof fields[key] === 'string' && fields[key] !== '') {
			body[key] = fields[key];
		}
	}
	if (fields.plannedAt) {
		body.plannedAt = new Date(fields.plannedAt as string).toISOString();
	}
	const channels = toStringArray(fields.integrationIds);
	if (channels.length) {
		body.integrationIds = channels;
	}

	return body;
}

async function createPost(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const channelId = this.getNodeParameter('channelId', i) as string;
	const type = this.getNodeParameter('type', i) as 'schedule' | 'now' | 'draft';
	const content = this.getNodeParameter('content', i) as string;
	const rawMedia = this.getNodeParameter('media', i, '') as unknown;
	const settingsParam = this.getNodeParameter('settings', i, {}) as {
		value?: IDataObject | null;
	};
	const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;

	let media;
	try {
		media = parseMedia(rawMedia);
	} catch (error) {
		throw new NodeOperationError(this.getNode(), (error as Error).message, { itemIndex: i });
	}

	// A draft has no date: it waits in Nadia's drafts until it is placed.
	let date: string | undefined;
	if (type === 'schedule') {
		const useFreeSlot = this.getNodeParameter('useFreeSlot', i, false) as boolean;
		if (useFreeSlot) {
			const slot = await nadiaApiRequest.call(this, 'GET', `/find-slot/${channelId}`);
			date = slot?.date;
			if (!date) {
				throw new NodeOperationError(
					this.getNode(),
					'Nadia returned no free slot for this channel',
					{ itemIndex: i },
				);
			}
		} else {
			date = new Date(this.getNodeParameter('date', i) as string).toISOString();
		}
	} else if (type === 'now') {
		// `now` still needs a valid date on the wire.
		date = new Date().toISOString();
	}

	const tags = toStringArray(additionalFields.tags).map((tag) => ({ value: tag, label: tag }));

	const body: IDataObject = {
		type,
		...(date ? { date } : {}),
		shortLink: (additionalFields.shortLink as boolean) ?? false,
		tags,
		posts: [
			{
				integration: { id: channelId },
				value: [
					{
						content: toPostHtml(content),
						image: media,
					},
				],
				...(additionalFields.group ? { group: additionalFields.group as string } : {}),
				settings: (settingsParam?.value ?? {}) as IDataObject,
			},
		],
	};

	return nadiaApiRequest.call(this, 'POST', '/posts', body);
}

async function uploadFile(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const binaryPropertyName = this.getNodeParameter('binaryPropertyName', i) as string;
	const binaryData = this.helpers.assertBinaryData(i, binaryPropertyName);
	const buffer = await this.helpers.getBinaryDataBuffer(i, binaryPropertyName);

	return uploadBinary.call(
		this,
		i,
		buffer,
		binaryData.fileName || 'file',
		binaryData.mimeType || 'application/octet-stream',
	);
}
