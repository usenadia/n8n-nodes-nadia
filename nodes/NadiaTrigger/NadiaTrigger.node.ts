import type {
	IDataObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { createHmac, timingSafeEqual } from 'crypto';

import {
	nadiaApiRequest,
	nadiaConfirmableRequest,
	type NadiaChannel,
} from '../Nadia/GenericFunctions';
import { LEGACY_FIELDS } from './legacyFields';
import { hasLegacySignature, toCurrentEnvelope, verifyLegacySignature } from './legacy';

export class NadiaTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Nadia Trigger',
		name: 'nadiaTrigger',
		icon: { light: 'file:nadia.svg', dark: 'file:nadia.dark.svg' },
		group: ['trigger'],
		version: [1, 2],
		defaultVersion: 2,
		subtitle: '={{$parameter["events"].join(", ")}}',
		// n8n's node search merges Nadia and Nadia Trigger into one entry and shows
		// this description for both, so it names what the action node does too.
		description:
			'Schedule social posts and answer comments and DMs with Nadia, and start workflows when a post is published or fails, a post is sent for approval, or a comment or a DM comes in',
		defaults: {
			name: 'Nadia Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'nadiaApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['post.published'],
				description: 'The events this trigger subscribes to',
				options: [
					{
						name: 'Approval Requested',
						value: 'approval.requested',
						description: 'A post was sent for approval',
					},
					{
						name: 'Automation Triggered',
						value: 'automation.triggered',
						description: 'A comment matched an automation and the reply was sent',
					},
					{
						name: 'Channel Connected',
						value: 'account.connected',
						description: 'A channel was added',
					},
					{
						name: 'Channel Disconnected',
						value: 'account.disconnected',
						description: 'A channel was removed',
					},
					{
						name: 'Channel Needs Reconnecting',
						value: 'account.needs_reconnect',
						description: 'A channel has to be connected again',
					},
					{
						name: 'Comment Received',
						value: 'comment.received',
						description: 'A comment was received on a post of a connected channel',
					},
					{
						name: 'DM Deleted',
						value: 'dm.deleted',
						description: 'Someone took back a direct message, on either side of the conversation',
					},
					{
						name: 'DM Received',
						value: 'dm.received',
						description: 'A direct message was received on a connected channel',
					},
					{
						name: 'DM Sent',
						value: 'dm.sent',
						description: 'A connected channel sent a direct message, from Nadia or from the app of the network',
					},
					{
						name: 'Email Captured',
						value: 'automation.email_captured',
						description: 'An automation recorded the email address of the person it is talking to',
					},
					{
						name: 'Inbox Item Updated',
						value: 'inbox.updated',
						description: 'An item of the inbox was marked done, or open again',
					},
					{
						name: 'Post Approved',
						value: 'approval.approved',
						description: 'A post was approved',
					},
					{
						name: 'Post Deleted',
						value: 'post.deleted',
						description: 'A post was deleted',
					},
					{
						name: 'Post Failed',
						value: 'post.failed',
						description: 'A post failed on every one of its channels',
					},
					{
						name: 'Post Failed on a Channel',
						value: 'post.account_failed',
						description: 'A post failed on one of its channels',
					},
					{
						name: 'Post Partially Published',
						value: 'post.partially_published',
						description: 'A post went live on some of its channels and failed on others',
					},
					{
						name: 'Post Published',
						value: 'post.published',
						description: 'A post was published on a channel',
					},
					{
						name: 'Post Published on a Channel',
						value: 'post.account_published',
						description: 'A post went live on one of its channels',
					},
					{
						name: 'Post Rejected',
						value: 'approval.rejected',
						description: 'A post was refused',
					},
					{
						name: 'Post Scheduled',
						value: 'post.scheduled',
						description: 'A post was scheduled, or got a new time',
					},
					{
						name: 'Post Waiting',
						value: 'post.account_waiting',
						description:
							'A post waits: its network did not take it and Nadia tries again (a daily limit, a passing trouble), or its channel has to be reconnected',
					},
					{
						name: 'Team Member Joined',
						value: 'team.member_joined',
						description: 'Someone accepted an invitation to the organization',
					},
				],
			},
			...LEGACY_FIELDS,
			{
				displayName: 'Additional Options',
				name: 'additionalOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { '@version': [{ _cnd: { gte: 2 } }] } },
				options: [
					{
						displayName: 'Channel Names or IDs',
						name: 'channelIds',
						type: 'multiOptions',
						typeOptions: {
							loadOptionsMethod: 'getChannels',
						},
						default: [],
						description:
							'Only fire for these channels. Leave empty for all of them. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Verify Signature',
						name: 'verifySignature',
						type: 'boolean',
						default: true,
						description:
							'Whether to reject deliveries whose webhook-signature does not match the secret handed out when this trigger registered itself. On unless you turn it off here.',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getChannels(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const channels: NadiaChannel[] = await nadiaApiRequest.call(this, 'GET', '/integrations');
				return (channels || []).map((channel) => ({
					name: `${channel.name} (${channel.identifier})`,
					value: channel.id,
				}));
			},
		},
	};

	webhookMethods = {
		default: {
			// n8n asks this on activation and whenever it repairs a workflow. A
			// webhook deleted from the Nadia UI must come back as « missing », not
			// as a duplicate registration.
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const webhookData = this.getWorkflowStaticData('node');
				if (!webhookData.webhookId) {
					return false;
				}

				// Its deletion failed when the workflow was turned off: it may hold
				// old settings, so it goes now and create() registers a fresh one.
				if (webhookData.deletePending) {
					try {
						await removeWebhook.call(this, webhookData.webhookId as string);
					} catch (error) {
						throw new NodeOperationError(
							this.getNode(),
							'Nadia could not delete the previous webhook of this trigger',
							{
								description: `${(error as Error).message}. Try again; if it keeps failing, delete the webhook "n8n — ${this.getWorkflow().name || 'workflow'}" in Nadia (Settings → Webhooks), or use an API key that manages its workspace, then activate the workflow again.`,
							},
						);
					}
					forgetWebhook(webhookData);
					return false;
				}

				try {
					await nadiaApiRequest.call(this, 'GET', `/webhooks/${webhookData.webhookId}`);
					return true;
				} catch (error) {
					// Only a 404 says the webhook is gone. On anything else (401, 429,
					// 5xx, network) it may still deliver: registering a second one would
					// run the workflow twice per event.
					if (!isNotFound(error)) {
						throw asNodeError.call(this, error);
					}
					forgetWebhook(webhookData);
					return false;
				}
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const webhookUrl = this.getNodeWebhookUrl('default') as string;
				const events = this.getNodeParameter('events') as string[];
				const { channelIds } = triggerOptions.call(this);
				const workflowName = this.getWorkflow().name || 'workflow';

				const body: IDataObject = {
					name: `n8n — ${workflowName}`,
					url: webhookUrl,
					events,
					integrations: channelIds.map((id) => ({ id })),
				};

				// Activating the workflow is the user's yes: if creating a webhook
				// waits for one in Nadia (Settings › AI agents › Agent permissions), it is confirmed.
				const response = await nadiaConfirmableRequest.call(this, 'POST', '/webhooks', {
					body,
					mode: 'auto',
				});

				if (!response?.id) {
					throw new NodeOperationError(
						this.getNode(),
						'Nadia did not return a webhook ID — the trigger was not registered',
					);
				}

				const webhookData = this.getWorkflowStaticData('node');
				webhookData.webhookId = response.id;
				// Returned once, on creation. Without it the node cannot verify
				// signatures, so `verifySignature` has to be turned off by hand.
				webhookData.secret = response.secret;

				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const webhookData = this.getWorkflowStaticData('node');
				if (!webhookData.webhookId) {
					return true;
				}

				try {
					await removeWebhook.call(this, webhookData.webhookId as string);
				} catch (error) {
					// Still there: keep its ID, so the next activation deletes it
					// instead of leaving it to deliver next to a new one.
					webhookData.deletePending = true;
					this.logger.warn('Nadia did not delete the webhook, the next activation will', {
						webhookId: webhookData.webhookId,
						error: (error as Error).message,
					});
					return false;
				}

				forgetWebhook(webhookData);
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const headers = this.getHeaderData() as Record<string, string>;
		const body = this.getBodyData() as IDataObject;
		const { verifySignature: verify } = triggerOptions.call(this);
		const webhookData = this.getWorkflowStaticData('node');
		const secret = webhookData.secret as string | undefined;

		if (verify && secret) {
			const standard = Boolean(
				headers['webhook-id'] && headers['webhook-timestamp'] && headers['webhook-signature'],
			);
			if (!standard && !hasLegacySignature(headers)) {
				return refuse.call(this, 400, 'Delivery is missing its Nadia signature headers');
			}

			// The raw body is what was signed; JSON.stringify of the parsed body is
			// byte-identical for what Nadia sends, and rawBody is used when n8n
			// kept it.
			const raw =
				(request as unknown as { rawBody?: Buffer }).rawBody?.toString('utf8') ??
				JSON.stringify(body);
			const signed =
				(standard && verifyStandardSignature(secret, headers, raw)) ||
				verifyLegacySignature(secret, headers, raw);
			if (!signed) {
				return refuse.call(this, 401, 'Nadia signature does not match');
			}
		}

		const delivery = toCurrentEnvelope(body);

		// Nadia filters by event server-side, but a webhook row edited in the app
		// could widen the list — keep the node honest about what it asked for.
		const wanted = this.getNodeParameter('events') as string[];
		if (delivery.type && wanted.length && !wanted.includes(delivery.type as string)) {
			// No workflowData at all: n8n answers 200 and starts no execution (an
			// empty list would still create one).
			return {};
		}

		return {
			workflowData: [this.helpers.returnJsonArray(delivery)],
		};
	}
}

/** The optional settings, wherever the version of the node keeps them. */
function triggerOptions(this: IHookFunctions | IWebhookFunctions): {
	channelIds: string[];
	verifySignature: boolean;
} {
	// Both contexts take (name, fallback); the union of their overloads does not.
	const read = (name: string, fallback: unknown) =>
		(this as IHookFunctions).getNodeParameter(name, fallback as never) as unknown;
	const options = (
		(this.getNode().typeVersion ?? 1) >= 2
			? read('additionalOptions', {})
			: {
					channelIds: read('channelIds', []),
					verifySignature: read('verifySignature', true),
				}
	) as { channelIds?: string[]; verifySignature?: boolean };
	return {
		channelIds: options.channelIds ?? [],
		verifySignature: options.verifySignature ?? true,
	};
}

function isNotFound(error: unknown): boolean {
	return error instanceof NodeApiError && String(error.httpCode) === '404';
}

/** An API error stays one; anything else (no credential, a wrong Host) keeps its own message. */
function asNodeError(this: IHookFunctions, error: unknown): NodeApiError | NodeOperationError {
	return error instanceof NodeApiError
		? new NodeApiError(this.getNode(), error as unknown as JsonObject)
		: new NodeOperationError(this.getNode(), error as Error);
}

function forgetWebhook(webhookData: IDataObject): void {
	delete webhookData.webhookId;
	delete webhookData.secret;
	delete webhookData.deletePending;
}

/**
 * Delete a webhook in Nadia; one that is already gone counts as deleted.
 * Deactivating the workflow is the user's yes, so a deletion that waits for a
 * confirmation is confirmed at once.
 */
async function removeWebhook(this: IHookFunctions, webhookId: string): Promise<void> {
	let answer;
	try {
		answer = await nadiaConfirmableRequest.call(this, 'DELETE', `/webhooks/${webhookId}`, {
			mode: 'auto',
		});
	} catch (error) {
		if (isNotFound(error)) return;
		throw asNodeError.call(this, error);
	}
	if (answer?.needsConfirmation) {
		throw new NodeOperationError(
			this.getNode(),
			'Nadia did not delete the webhook: it still waits for a yes',
		);
	}
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * `webhook-signature` (Standard Webhooks) is `v1,` and the base64
 * HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with
 * the secret's part after `whsec_` decoded from base64 (the secret as it is
 * when that part is not base64, as Nadia signs). The header may carry
 * several signatures, space-separated.
 */
function verifyStandardSignature(
	secret: string,
	headers: Record<string, string | undefined>,
	raw: string,
): boolean {
	const id = headers['webhook-id'];
	const timestamp = headers['webhook-timestamp'];
	const signatures = headers['webhook-signature'];
	if (!id || !timestamp || !signatures) return false;
	const rest = secret.startsWith('whsec_') ? secret.slice(6) : '';
	const decoded = BASE64.test(rest) ? Buffer.from(rest, 'base64') : Buffer.alloc(0);
	const key = decoded.length > 0 ? decoded : Buffer.from(secret);
	const expected = Buffer.from(
		createHmac('sha256', key).update(`${id}.${timestamp}.${raw}`).digest('base64'),
	);
	return signatures.split(' ').some((part) => {
		const [version, signature] = part.split(',', 2);
		if (version !== 'v1' || !signature) return false;
		const given = Buffer.from(signature);
		return given.length === expected.length && timingSafeEqual(given, expected);
	});
}

/**
 * Answer a refused delivery with a 4xx and start nothing. Throwing would make
 * n8n answer 500, and Nadia retries a 5xx for about 41 hours although the signature
 * will not change; a 4xx (other than 408 and 429) is not retried.
 */
function refuse(this: IWebhookFunctions, status: 400 | 401, error: string): IWebhookResponseData {
	this.logger?.debug(`Nadia Trigger refused a delivery: ${error}`);
	this.getResponseObject().status(status).json({ error });
	return { noWebhookResponse: true };
}
