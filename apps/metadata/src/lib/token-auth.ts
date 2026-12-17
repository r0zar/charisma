import { verifySignedRequestWithTimestamp } from 'blaze-sdk';

/**
 * Who may change a token's metadata or picture: our services (x-api-key), or the token contract's
 * deployer, who signs {message: contractId, timestamp} (x-timestamp header; valid for 5 minutes).
 */
export async function authorizeTokenWrite(request: Request, contractId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const apiKey = request.headers.get('x-api-key');
    if (apiKey && process.env.METADATA_API_KEY && apiKey === process.env.METADATA_API_KEY) return { ok: true };
    if (!request.headers.get('x-signature') || !request.headers.get('x-public-key')) {
        return { ok: false, error: 'Missing authentication headers' };
    }
    const result = await verifySignedRequestWithTimestamp(request, {
        message: contractId,
        expectedAddress: contractId.split('.')[0],
    });
    return result.ok ? { ok: true } : { ok: false, error: result.error ?? 'Signature not valid for this contract' };
}
