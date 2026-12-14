import type { IDataObject } from 'n8n-workflow';
import { createHmac, timingSafeEqual } from 'crypto';

/*
 * Nadia's webhooks of before, kept only so that nothing breaks: a Nadia
 * server of before, and the webhooks this node registered with it, sign
 * with `X-Nadia-Signature` and send the envelope
 * `{ id, event, occurredAt, organizationId, data }`. Everything the node
 * knows of that format is in this file; remove it with Nadia's (and its two
 * uses in NadiaTrigger.node.ts) once no webhook of before is left.
 */

/** Whether the delivery carries the signature headers of before. */
export function hasLegacySignature(headers: Record<string, string | undefined>): boolean {
	return Boolean(headers['x-nadia-signature'] && headers['x-nadia-timestamp']);
}

/**
 * `X-Nadia-Signature` is `sha256=` and the hex HMAC-SHA256, keyed with the
 * secret as it is, of `<X-Nadia-Timestamp>.<raw body>`.
 */
export function verifyLegacySignature(
	secret: string,
	headers: Record<string, string | undefined>,
	raw: string,
): boolean {
	const signature = headers['x-nadia-signature'];
	const timestamp = headers['x-nadia-timestamp'];
	if (!signature || !timestamp) return false;
	const expected = Buffer.from(
		`sha256=${createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')}`,
	);
	const given = Buffer.from(signature);
	return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * A delivery of before, in today's envelope (`type`, `id`, `timestamp`,
 * `workspace_id`, `data`), so that a workflow reads the same fields
 * whichever format came. A delivery that has `type` is left as it is.
 */
export function toCurrentEnvelope(body: IDataObject): IDataObject {
	if (body.type !== undefined || body.event === undefined) return body;
	return {
		type: body.event,
		id: body.id,
		timestamp: body.occurredAt,
		workspace_id: null,
		...(body.test === undefined ? {} : { test: body.test }),
		data: body.data,
	};
}
