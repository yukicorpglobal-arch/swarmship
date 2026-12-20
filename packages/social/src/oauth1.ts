import { createHmac, randomBytes } from 'node:crypto';

export interface OAuth1Credentials {
  consumerKey: string;
  consumerSecret: string;
  accessToken: string;
  accessTokenSecret: string;
}

function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export function buildOAuth1Header(params: {
  method: string;
  url: string;
  credentials: OAuth1Credentials;
  timestamp?: number;
  nonce?: string;
}): string {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: params.credentials.consumerKey,
    oauth_nonce: params.nonce ?? randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(params.timestamp ?? Math.floor(Date.now() / 1000)),
    oauth_token: params.credentials.accessToken,
    oauth_version: '1.0',
  };

  const parsedUrl = new URL(params.url);
  const baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
  const allParams: Array<[string, string]> = Object.entries(oauthParams);
  parsedUrl.searchParams.forEach((v, k) => {
    allParams.push([k, v]);
  });

  const normalizedParams = allParams
    .map(([k, v]) => [rfc3986Encode(k), rfc3986Encode(v)] as const)
    .sort(([ak, av], [bk, bv]) => (ak === bk ? av.localeCompare(bv) : ak.localeCompare(bk)))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const signatureBase = [
    params.method.toUpperCase(),
    rfc3986Encode(baseUrl),
    rfc3986Encode(normalizedParams),
  ].join('&');

  const signingKey = [
    rfc3986Encode(params.credentials.consumerSecret),
    rfc3986Encode(params.credentials.accessTokenSecret),
  ].join('&');

  const signature = createHmac('sha1', signingKey)
    .update(signatureBase)
    .digest('base64');

  const headerPairs = Object.entries({ ...oauthParams, oauth_signature: signature })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${rfc3986Encode(k)}="${rfc3986Encode(v)}"`)
    .join(', ');

  return `OAuth ${headerPairs}`;
}
