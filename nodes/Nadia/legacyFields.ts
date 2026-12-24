import type { INodeProperties } from 'n8n-workflow';

/**
 * The optional fields of version 1 of the Nadia node, as they were.
 *
 * Version 2 (package 0.7.0) moved them into collections. n8n drops a saved
 * value whose field is gone, so a workflow built on version 1 would lose its
 * date window, its filters or its media without a word: those nodes keep these
 * fields, and only they show them.
 */
export function legacyFields(stageOptions: Array<{ name: string; value: string }>): INodeProperties[] {
	return [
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
				show: { '@version': [1], operation: ['createPost', 'getPosts'] },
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
				show: { '@version': [1], operation: ['createPost'] },
			},
		},
		{
			displayName: 'Start Date',
			name: 'startDate',
			type: 'dateTime',
			default: '',
			description: 'Beginning of the window. Defaults to 30 days ago when left empty.',
			displayOptions: {
				show: { '@version': [1], operation: ['getPosts'] },
			},
		},
		{
			displayName: 'End Date',
			name: 'endDate',
			type: 'dateTime',
			default: '',
			description: 'End of the window. Defaults to now when left empty.',
			displayOptions: {
				show: { '@version': [1], operation: ['getPosts'] },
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
				show: { '@version': [1], operation: ['getPosts'] },
			},
		},
		{
			displayName: 'Column',
			name: 'stageFilter',
			type: 'options',
			options: [{ name: 'All', value: '' }, ...stageOptions],
			default: '',
			description:
				'Only return the cards of this column. Deprecated: Nadia removes the columns on January 23, 2027.',
			displayOptions: {
				show: { '@version': [1], operation: ['getContents'] },
			},
		},
	];
}
