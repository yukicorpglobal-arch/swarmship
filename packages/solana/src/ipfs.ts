import { createHash } from 'node:crypto';
import type { ShipConcept, SwarmConfig } from '@swarmship/core';

export interface IpfsUploadResult {
  metadataUri: string;
  imageUri: string;
  dryRun: boolean;
}

export async function uploadMetadataToIpfs(
  concept: ShipConcept,
  imageBuffer: Buffer,
  config: SwarmConfig
): Promise<IpfsUploadResult> {
  if (config.dryRun) {
    const hash = createHash('sha256')
      .update(`${concept.name}:${concept.symbol}:${concept.description}`)
      .digest('hex')
      .slice(0, 16);
    return {
      imageUri: `ipfs://dryrun-img-${hash}`,
      metadataUri: `ipfs://dryrun-meta-${hash}`,
      dryRun: true,
    };
  }

  if (config.pinataJwt) {
    const ext = concept.mascotMimeType === 'image/png' ? 'png' : 'svg';
    const fileForm = new FormData();
    const fileBytes = new Uint8Array(imageBuffer);
    fileForm.append(
      'file',
      new Blob([fileBytes], { type: concept.mascotMimeType }),
      `${concept.symbol.toLowerCase()}.${ext}`
    );

    const imgRes = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.pinataJwt}`,
      },
      body: fileForm,
    });
    if (!imgRes.ok) {
      throw new Error(`Pinata image upload failed (${imgRes.status}): ${await imgRes.text()}`);
    }
    const imgJson = (await imgRes.json()) as { IpfsHash: string };
    const imageUri = `https://gateway.pinata.cloud/ipfs/${imgJson.IpfsHash}`;

    const metadata = {
      name: concept.name,
      symbol: concept.symbol,
      description: concept.description,
      image: imageUri,
      twitter: 'https://x.com/yukicorptek',
      telegram: 'https://t.me/+IA4TWgXBIcBhNmNh',
      website: 'https://github.com/yukicorpglobal-arch/swarmship',
      showName: true,
      createdOn: 'https://pump.fun',
    };

    const metaRes = await fetch('https://api.pinata.cloud/pinning/pinJSONToIPFS', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.pinataJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        pinataContent: metadata,
        pinataMetadata: { name: `swarmship-${concept.symbol.toLowerCase()}` },
      }),
    });
    if (!metaRes.ok) {
      throw new Error(`Pinata metadata upload failed (${metaRes.status}): ${await metaRes.text()}`);
    }
    const metaJson = (await metaRes.json()) as { IpfsHash: string };
    return {
      imageUri,
      metadataUri: `https://gateway.pinata.cloud/ipfs/${metaJson.IpfsHash}`,
      dryRun: false,
    };
  }

  // Fallback to Pump.fun IPFS endpoint when PINATA_JWT is not configured
  const ext = concept.mascotMimeType === 'image/png' ? 'png' : 'svg';
  const form = new FormData();
  const fileBytes = new Uint8Array(imageBuffer);
  form.append(
    'file',
    new Blob([fileBytes], { type: concept.mascotMimeType }),
    `${concept.symbol.toLowerCase()}.${ext}`
  );
  form.append('name', concept.name);
  form.append('symbol', concept.symbol);
  form.append('description', concept.description);
  form.append('twitter', 'https://x.com/yukicorptek');
  form.append('telegram', 'https://t.me/+IA4TWgXBIcBhNmNh');
  form.append('website', 'https://github.com/yukicorpglobal-arch/swarmship');
  form.append('showName', 'true');

  const res = await fetch('https://pump.fun/api/ipfs', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Pump.fun IPFS upload failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { metadataUri: string; metadata?: { image?: string } };
  return {
    imageUri: data.metadata?.image ?? '',
    metadataUri: data.metadataUri,
    dryRun: false,
  };
}
