import { verifySignedRequestWithTimestamp, buildTimestampedSignatureHeaders, type SignedMessageWithTimestamp } from 'blaze-sdk';

/** What the admin wallet signs (blaze-sdk's signMessageWithTimestamp) to change Invest's pool list or the token cache, as Invest's admin routes take */
export const ADMIN_AUTH_MESSAGE = 'dex-cache-admin-access';

/** Server actions that write to the shared KV check this first: anyone can call a server action */
export async function checkAdminSignature(auth: SignedMessageWithTimestamp): Promise<{ ok: true } | { ok: false; error: string }> {
    const result = await verifySignedRequestWithTimestamp(new Request('https://admin.invalid', { headers: buildTimestampedSignatureHeaders(auth) }), {
        message: ADMIN_AUTH_MESSAGE,
        expectedAddress: process.env.ADMIN_WALLET_ADDRESS || 'SP2ZNGJ85ENDY6QRHQ5P2D4FXKGZWCKTB2T0Z55KS',
    }).catch((e: Error) => ({ ok: false as const, error: e.message })); // a malformed signature throws instead of failing
    return result.ok ? { ok: true } : { ok: false, error: `Only the Charisma admin wallet can list this (${result.error})` };
}
