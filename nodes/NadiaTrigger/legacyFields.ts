import type { INodeProperties } from 'n8n-workflow';

/**
 * The optional fields of version 1 of the Nadia Trigger, as they were.
 *
 * Version 2 (package 0.7.0) moved them into Additional Options. n8n drops a
 * saved value whose field is gone: a trigger kept to one channel would start
 * firing for all of them, so version 1 keeps these fields.
 */
export const LEGACY_FIELDS: INodeProperties[] = [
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
		displayOptions: { show: { '@version': [1] } },
	},
	{
		displayName: 'Verify Signature',
		name: 'verifySignature',
		type: 'boolean',
		default: true,
		description:
			'Whether to reject deliveries whose webhook-signature does not match the secret handed out when this trigger registered itself',
		displayOptions: { show: { '@version': [1] } },
	},
];
