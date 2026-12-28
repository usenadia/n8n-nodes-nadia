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
	type NadiaMedia,
	type NadiaWorkspace,
} from './GenericFunctions';
import { legacyFields } from './legacyFields';
import { uploadBinary, uploadFromUrl } from './Upload';

const POST_OPS = ['createPost'];

// What the Workspace field sends when the channel list is not narrowed.
const ALL_WORKSPACES = 'all';

// The operations whose route can wait for a yes (Settings › AI agents › Agent permissions).
const CONFIRMABLE_OPS = ['deletePost'];

// The operations on the comments and the private messages of one channel.
const INBOX_OPS = ['getComments', 'getConversation', 'replyToComment', 'sendMessage'];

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
		description:
			'Schedule, draft or immediately publish a post on one channel. On YouTube, it only creates a draft that you approve in Nadia.',
		action: 'Create a post',
	},
	{
		name: 'Delete Post',
		value: 'deletePost',
		description:
			'Delete a post by ID. A YouTube video that is online is deleted in the Nadia app only.',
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
		description: 'Get the live analytics of one channel. Not YouTube: in the Nadia app only.',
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
		name: 'Get Comments',
		value: 'getComments',
		description:
			'Get the comments under a post, replies included (Instagram, Facebook Page, Threads, TikTok). Not YouTube: in the Nadia app only.',
		action: 'Get many comments',
	},
	{
		name: 'Get Conversation',
		value: 'getConversation',
		description: 'Get the private messages exchanged with one person',
		action: 'Get a conversation',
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
		description:
			'Move a card to a column of the old board. Deprecated: Nadia removes the columns on January 23, 2027.',
		action: 'Move a card',
	},
	{
		name: 'Reply to Comment',
		value: 'replyToComment',
		description:
			'Post a public reply under a comment, as the channel. Not on YouTube: in the Nadia app only.',
		action: 'Reply to a comment',
	},
	{
		name: 'Send Message',
		value: 'sendMessage',
		description:
			'Send a private message (DM) to someone who wrote to the channel (Instagram, Bluesky, Mastodon, Messenger once Meta has granted it to the Page)',
		action: 'Send a message',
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
		icon: { light: 'file:nadia.svg', dark: 'file:nadia.dark.svg' },
		group: ['output'],
		version: [1, 2],
		defaultVersion: 2,
		subtitle: SUBTITLE,
		description:
			'Schedule social posts, answer comments and DMs, upload media, read analytics and fill the content board with Nadia',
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

			...legacyFields(STAGE_OPTIONS),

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
				required: true,
				default: 'all',
				description:
					'Narrow the channel list to one workspace. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: {
					show: {
						'@version': [{ _cnd: { gte: 2 } }],
						operation: POST_OPS,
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
			{
				displayName: 'Channel Name or ID',
				name: 'channelId',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getChannels',
				},
				required: true,
				default: '',
				description:
					'The channel the comment or the message is on: data.integrationId in an event of the Nadia Trigger. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: {
					show: { operation: INBOX_OPS },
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
				required: true,
				default: 'schedule',
				description:
					'Whether to schedule the post, publish it now, or keep it as a draft. On YouTube, Schedule and Now also make a draft: nothing goes out before you approve it in Nadia, and the output gives the link to the approval list.',
				displayOptions: {
					show: { operation: POST_OPS },
				},
			},
			{
				displayName: 'Use Next Free Slot',
				name: 'useFreeSlot',
				type: 'boolean',
				required: true,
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
						displayName: 'Media',
						name: 'media',
						type: 'fixedCollection',
						typeOptions: { multipleValues: true },
						placeholder: 'Add Media',
						default: {},
						description: 'Files to attach, in order, as returned by an Upload operation',
						displayOptions: { show: { '@version': [{ _cnd: { gte: 2 } }] } },
						options: [
							{
								displayName: 'File',
								name: 'file',
								values: [
									{
										displayName: 'Media ID',
										name: 'id',
										type: 'string',
										default: '',
										required: true,
										description: 'The ID returned by an Upload operation',
									},
									{
										displayName: 'Media Path',
										name: 'path',
										type: 'string',
										default: '',
										required: true,
										description: 'The path returned by the same Upload operation',
									},
								],
							},
						],
					},
					{
						displayName: 'Media Input Field',
						name: 'mediaField',
						type: 'string',
						default: '',
						placeholder: 'e.g. files',
						description:
							'Name of the field of the input item that holds a list of media, each with its ID and path. Use it when the number of files changes from one post to the next.',
						displayOptions: { show: { '@version': [{ _cnd: { gte: 2 } }] } },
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
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: {
					show: { '@version': [{ _cnd: { gte: 2 } }], operation: ['getPosts'] },
				},
				options: [
					{
						displayName: 'Channel Name or ID',
						name: 'channelId',
						type: 'options',
						typeOptions: {
							loadOptionsMethod: 'getChannels',
						},
						default: '',
						description:
							'Only return posts of this channel. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'End Date',
						name: 'endDate',
						type: 'dateTime',
						default: '',
						description: 'End of the window. Defaults to now when left empty.',
					},
					{
						displayName: 'Start Date',
						name: 'startDate',
						type: 'dateTime',
						default: '',
						description: 'Beginning of the window. Defaults to 30 days ago when left empty.',
					},
					{
						displayName: 'Workspace Name or ID',
						name: 'workspaceId',
						type: 'options',
						typeOptions: {
							loadOptionsMethod: 'getWorkspaces',
						},
						default: 'all',
						description:
							'Only return posts of this workspace. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
				],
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
				displayName: 'Delete on the Network Too',
				name: 'deleteOnPlatform',
				type: 'boolean',
				default: false,
				required: true,
				description:
					'Whether to delete a published post, on its network and in Nadia, for good. Off, a published post is refused and nothing is deleted. A post not published yet is deleted either way.',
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
				required: true,
				default: 'preview',
				description:
					'In Nadia, Settings › AI agents › Agent permissions, an action can wait for a yes (by default, every deletion does). See https://usenadia.com/docs/public-api/confirmations.',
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
			// Comments
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Media ID',
				name: 'mediaId',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. 18000000000000000',
				description:
					'ID of the post on its network: data.mediaId in a Comment Received event, or the releaseId of a post returned by Get Posts',
				displayOptions: {
					show: { operation: ['getComments'] },
				},
			},
			{
				displayName: 'Comment ID',
				name: 'commentId',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. 17991234567890123',
				description:
					'ID of the comment to answer: the one of the comment in a Comment Received event (data.comment), or of a comment returned by Get Comments',
				displayOptions: {
					show: { operation: ['replyToComment'] },
				},
			},
			{
				displayName: 'Reply',
				name: 'replyText',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				required: true,
				description:
					'The public reply, in plain text. The limit of the network applies: 2,200 characters on Instagram, 500 on Threads, 300 on Bluesky, 150 on TikTok. On Mastodon, start it with the @username of the person.',
				displayOptions: {
					show: { operation: ['replyToComment'] },
				},
			},

			// ──────────────────────────────────────────────────────────────
			// Private messages
			// ──────────────────────────────────────────────────────────────
			{
				displayName: 'Conversation ID',
				name: 'conversationId',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. 1234567890123456',
				description:
					'ID of the conversation, or of the person. After a DM Received event, use the ID of the sender (data.sender): its data.conversationId can be empty.',
				displayOptions: {
					show: { operation: ['getConversation'] },
				},
			},
			{
				displayName: 'Additional Options',
				name: 'conversationOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: { operation: ['getConversation'] },
				},
				options: [
					{
						displayName: 'Before',
						name: 'before',
						type: 'string',
						default: '',
						description:
							'Get older messages: the messages.paging.before of the previous answer, there when older messages remain',
					},
					{
						displayName: 'Messages',
						name: 'messageCount',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 200 },
						default: 50,
						description: 'How many messages to return, the newest first (200 at most)',
					},
				],
			},
			{
				displayName: 'Recipient ID',
				name: 'recipientId',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. 1234567890123456',
				description:
					'ID of the person: the one of the sender in a DM Received event (data.sender), or the personId returned by Get Conversation',
				displayOptions: {
					show: { operation: ['sendMessage'] },
				},
			},
			{
				displayName: 'Text',
				name: 'messageText',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				required: true,
				description:
					'The message, in plain text, 1,000 characters at most. Instagram and Messenger take it within 24 hours of the last message of the person. On Mastodon, it must name the person (@name@server).',
				displayOptions: {
					show: { operation: ['sendMessage'] },
				},
			},
			{
				displayName: 'Additional Fields',
				name: 'messageFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: { operation: ['sendMessage'] },
				},
				options: [
					{
						displayName: 'Link Button Text',
						name: 'linkButtonText',
						type: 'string',
						default: '',
						description:
							'Label of the link button, 20 characters at most. Defaults to "Open" when left empty.',
					},
					{
						displayName: 'Link URL',
						name: 'linkUrl',
						type: 'string',
						default: '',
						placeholder: 'e.g. https://example.com/menu',
						description:
							'Full address, sent as a button under the text, which is then cut at 640 characters. Instagram and Messenger only: on Bluesky and Mastodon, write the link in the text.',
					},
					{
						displayName: 'Quoted Message ID',
						name: 'replyTo',
						type: 'string',
						default: '',
						description:
							'ID of a message of the conversation to quote, such as the one of a DM Received event (data.message). Instagram only.',
					},
				],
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
				required: true,
				default: 'IDEA',
				description:
					'Column of the old board the card goes to. Deprecated: Nadia removes the columns on January 23, 2027.',
				displayOptions: {
					show: { operation: ['createContent', 'moveContent'] },
				},
			},
			{
				displayName: 'Filters',
				name: 'cardFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: {
					show: { '@version': [{ _cnd: { gte: 2 } }], operation: ['getContents'] },
				},
				options: [
					{
						displayName: 'Column',
						name: 'stage',
						type: 'options',
						options: STAGE_OPTIONS,
						default: 'IDEA',
						description:
							'Only return the cards of this column. Deprecated: Nadia removes the columns on January 23, 2027.',
					},
				],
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
				required: true,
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
					isOneWorkspace(workspaceId) ? { workspace: workspaceId } : undefined,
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
				// Without an entry holding the field's default, n8n flags that default
				// as « not supported ». It was '' in version 1.
				return [
					{ name: 'All Workspaces', value: isVersion2(this.getNode()) ? ALL_WORKSPACES : '' },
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

				// A setting this channel has a default for is neither mandatory nor
				// shown: n8n fills an untouched toggle with `false`, which would win
				// over the default. Added by hand, it wins for this post.
				let defaults: IDataObject = {};
				try {
					defaults =
						(await nadiaApiRequest.call(this, 'GET', `/integrations/${channelId}/defaults`))
							?.defaults ?? {};
				} catch {
					// a key without the right to read them: every setting is shown
				}

				const fields: ResourceMapperField[] = Object.entries(
					schema.properties as Record<string, IDataObject>,
				).map(([key, definition]) => ({
					id: key,
					displayName: String(definition?.title || key),
					required: required.includes(key) && !(key in defaults),
					removed: key in defaults,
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
					const stage = (
						isVersion2(this.getNode())
							? (this.getNodeParameter('cardFilters', i, {}) as IDataObject).stage
							: this.getNodeParameter('stageFilter', i, '')
					) as string | undefined;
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
						...(this.getNodeParameter('deleteOnPlatform', i, false)
							? { query: { deleteOnPlatform: 'true' } }
							: {}),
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
				} else if (operation === 'getComments') {
					const channelId = requiredId.call(this, i, 'channelId', 'Channel');
					const mediaId = requiredId.call(this, i, 'mediaId', 'Media ID');
					responseData = await nadiaApiRequest.call(
						this,
						'GET',
						`/inbox/comments/${encodeURIComponent(channelId)}/${encodeURIComponent(mediaId)}`,
					);
				} else if (operation === 'replyToComment') {
					const commentId = requiredId.call(this, i, 'commentId', 'Comment ID');
					responseData = await nadiaApiRequest.call(
						this,
						'POST',
						`/inbox/comments/${encodeURIComponent(commentId)}/reply`,
						{
							integrationId: requiredId.call(this, i, 'channelId', 'Channel'),
							message: this.getNodeParameter('replyText', i) as string,
						},
					);
				} else if (operation === 'getConversation') {
					const channelId = requiredId.call(this, i, 'channelId', 'Channel');
					const conversationId = requiredId.call(this, i, 'conversationId', 'Conversation ID');
					const { before, messageCount } = this.getNodeParameter(
						'conversationOptions',
						i,
						{},
					) as IDataObject;
					responseData = await nadiaApiRequest.call(
						this,
						'GET',
						`/inbox/${encodeURIComponent(channelId)}/${encodeURIComponent(conversationId)}`,
						undefined,
						{
							...(messageCount ? { limit: messageCount } : {}),
							...(before ? { before } : {}),
						},
					);
				} else if (operation === 'sendMessage') {
					const channelId = requiredId.call(this, i, 'channelId', 'Channel');
					responseData = await nadiaApiRequest.call(
						this,
						'POST',
						`/inbox/${encodeURIComponent(channelId)}/send`,
						messageBody.call(this, i),
					);
				} else if (operation === 'getPosts') {
					const fallback = defaultDateRange(30);
					const filters = postFilters.call(this, i);
					const startDate = filters.startDate || fallback.startDate;
					const endDate = filters.endDate || fallback.endDate;
					const { channelId, workspaceId } = filters;

					const response = await nadiaApiRequest.call(this, 'GET', '/posts', undefined, {
						startDate,
						endDate,
						...(channelId ? { integration: channelId } : {}),
						// `group` on this route is the publication group (the posts sent
						// together), not the workspace: the workspace goes in `workspace`.
						...(isOneWorkspace(workspaceId) ? { workspace: workspaceId } : {}),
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
					// The message of an API error is generic (« Bad request - please check
					// your parameters »): what Nadia answered is in its description. Both
					// in `error`, alone in the item: beside another field, n8n no longer
					// sends the item to the error output (On Error: Using Error Output).
					const { message, description } = error as NodeApiError;
					returnData.push({
						json: { error: description ? `${message}: ${description}` : message },
						pairedItem: { item: i },
					});
					continue;
				}
				// Both constructors hand back an error that is already theirs, so an API
				// error keeps its HTTP context; a plain Error from a validation helper
				// (parseMedia…) gains the node and the item.
				if (error instanceof NodeApiError) {
					// The constructor returns that same error: the item goes on it here.
					error.context = { ...error.context, itemIndex: i };
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}

/** Version 2 holds its optional fields in collections (see legacyFields.ts). */
function isVersion2(node: { typeVersion?: number }): boolean {
	return (node.typeVersion ?? 1) >= 2;
}

function isOneWorkspace(workspaceId: string | undefined): boolean {
	return !!workspaceId && workspaceId !== ALL_WORKSPACES;
}

/**
 * An ID that goes in the path or names the person. An expression that finds
 * nothing (the conversationId of a DM can be null) would otherwise call
 * another route, or fail with a message about something else.
 */
function requiredId(this: IExecuteFunctions, i: number, name: string, label: string): string {
	const id = String(this.getNodeParameter(name, i, '') ?? '').trim();
	if (!id) {
		throw new NodeOperationError(this.getNode(), `${label} is empty`, { itemIndex: i });
	}
	return id;
}

/** The private message of an item, with only the options that were filled. */
function messageBody(this: IExecuteFunctions, i: number): IDataObject {
	const fields = this.getNodeParameter('messageFields', i, {}) as IDataObject;
	const body: IDataObject = {
		recipientId: requiredId.call(this, i, 'recipientId', 'Recipient ID'),
		text: this.getNodeParameter('messageText', i) as string,
	};
	for (const key of ['linkUrl', 'linkButtonText', 'replyTo'] as const) {
		const value = String(fields[key] ?? '').trim();
		if (value) {
			body[key] = value;
		}
	}
	return body;
}

interface PostFilters {
	startDate?: string;
	endDate?: string;
	channelId?: string;
	workspaceId?: string;
}

/** The filters of Get Posts, wherever the version of the node keeps them. */
function postFilters(this: IExecuteFunctions, i: number): PostFilters {
	if (isVersion2(this.getNode())) {
		return this.getNodeParameter('filters', i, {}) as PostFilters;
	}
	return {
		startDate: this.getNodeParameter('startDate', i, '') as string,
		endDate: this.getNodeParameter('endDate', i, '') as string,
		channelId: this.getNodeParameter('postsChannelId', i, '') as string,
		workspaceId: this.getNodeParameter('workspaceId', i, '') as string,
	};
}

/** The media of a post: the files listed in the node, then those of the input field. */
function postMedia(this: IExecuteFunctions, i: number, additionalFields: IDataObject): NadiaMedia[] {
	if (!isVersion2(this.getNode())) {
		return parseMedia(this.getNodeParameter('media', i, ''));
	}

	const listed = parseMedia((additionalFields.media as IDataObject | undefined)?.file ?? []);
	const field = String(additionalFields.mediaField ?? '').trim();
	if (!field) {
		return listed;
	}

	const value = this.getInputData()[i].json[field];
	if (value === undefined || value === null) {
		// A post silently sent without its image is worse than an error.
		throw new NodeOperationError(
			this.getNode(),
			`The input item has no field "${field}" to read the media from`,
			{ itemIndex: i },
		);
	}
	return [...listed, ...parseMedia(value)];
}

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

// The fields of the collection that were actually filled, as the API names
// them. An empty collection sends nothing, so an update leaves the card as is.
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
	const settingsParam = this.getNodeParameter('settings', i, {}) as {
		value?: IDataObject | null;
	};
	const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;

	let media;
	try {
		media = postMedia.call(this, i, additionalFields);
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
				settings: sentSettings(settingsParam),
			},
		],
	};

	return nadiaApiRequest.call(this, 'POST', '/posts', body);
}

/**
 * The settings the user filled. n8n sends `null` for a field left empty, and
 * keeps the value of a field taken off: sent, both would win over the
 * channel's own default in Nadia.
 */
function sentSettings(param: {
	value?: IDataObject | null;
	schema?: ResourceMapperField[];
}): IDataObject {
	const off = new Set((param?.schema ?? []).filter((f) => f.removed).map((f) => f.id));
	return Object.fromEntries(
		Object.entries(param?.value ?? {}).filter(
			([key, value]) => value !== null && value !== undefined && !off.has(key),
		),
	) as IDataObject;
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
