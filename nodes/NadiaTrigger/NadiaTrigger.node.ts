import type {
	IDataObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { createHmac, timingSafeEqual } from 'crypto';

import {
	nadiaApiRequest,
	nadiaConfirmableRequest,
	type NadiaChannel,
} from '../Nadia/GenericFunctions';
import { hasLegacySignature, toCurrentEnvelope, verifyLegacySignature } from './legacy';

export class NadiaTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Nadia Trigger',
		name: 'nadiaTrigger',
		icon: 'file:nadia.svg',
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		// n8n's node search merges Nadia and Nadia Trigger into one entry and shows
		// this description for both, so it names what the action node does too.
		description:
			'Schedule social posts with Nadia, and start workflows when a post is published or fails, a post is sent for approval, or a comment or a DM comes in',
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
						name: 'DM Received',
						value: 'dm.received',
						description: 'A direct message was received on a connected channel',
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
						name: 'Team Member Joined',
						value: 'team.member_joined',
						description: 'Someone accepted an invitation to the organization',
					},
				],
			},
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
					'Whether to reject deliveries whose webhook-signature does not match the secret handed out when this trigger registered itself',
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

				try {
					await nadiaApiRequest.call(this, 'GET', `/webhooks/${webhookData.webhookId}`);
					return true;
				} catch {
					delete webhookData.webhookId;
					delete webhookData.secret;
					return false;
				}
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const webhookUrl = this.getNodeWebhookUrl('default') as string;
				const events = this.getNodeParameter('events') as string[];
				const channelIds = (this.getNodeParameter('channelIds', []) as string[]) || [];
				const workflowName = this.getWorkflow().name || 'workflow';

				const body: IDataObject = {
					name: `n8n — ${workflowName}`,
					url: webhookUrl,
					events,
					integrations: channelIds.map((id) => ({ id })),
				};

				// Activating the workflow is the user's yes: if creating a webhook
				// waits for one in Nadia (Settings › API & MCP), it is confirmed.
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
					// Deactivating the workflow is the user's yes: deleting a webhook
					// waits for one by default, and without it the webhook would stay
					// in Nadia, delivering to a URL nobody listens to.
					const answer = await nadiaConfirmableRequest.call(
						this,
						'DELETE',
						`/webhooks/${webhookData.webhookId}`,
						{ mode: 'auto' },
					);
					if (answer?.needsConfirmation) {
						this.logger.warn('Nadia did not delete the webhook: it still waits for a yes', {
							webhookId: webhookData.webhookId,
						});
					}
				} catch (error) {
					// Already gone on the Nadia side (deleted from the app) — nothing to
					// clean up, but say so rather than swallow it.
					this.logger.debug('Nadia webhook already removed', {
						webhookId: webhookData.webhookId,
						error: (error as Error).message,
					});
				}

				delete webhookData.webhookId;
				delete webhookData.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const headers = this.getHeaderData() as Record<string, string>;
		const body = this.getBodyData() as IDataObject;
		const verify = this.getNodeParameter('verifySignature', true) as boolean;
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
			return { noWebhookResponse: false, workflowData: [] };
		}

		return {
			workflowData: [this.helpers.returnJsonArray(delivery)],
		};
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
