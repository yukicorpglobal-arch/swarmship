import { GoogleGenAI } from '@google/genai';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '@swarmship/core';

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is missing in .env');
  }
  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey, apiVersion: 'v1beta' });
  const prompt =
    'High-contrast 1:1 square crypto token emblem for SwarmShip on Solana: a sleek minimalist futuristic flagship vessel surrounded by 6 tiny glowing orbital drone sparks in a circular halo, midnight-navy dark gradient background, electric cyan and emerald accents, bold clean vector emblem style, crisp at 64x64 avatar size, NO text, NO letters, NO watermark.';

  const res = await ai.interactions.create({
    model: config.geminiImageModel,
    response_modalities: ['image'],
    input: prompt,
  });

  const img = res.output_image;
  if (!img?.data) {
    throw new Error('Gemini image model returned no image output.');
  }

  const outDir = resolve(process.cwd(), 'assets');
  mkdirSync(outDir, { recursive: true });
  const outPath = resolve(outDir, 'swarmship-logo.png');
  const buf = Buffer.from(img.data, 'base64');
  writeFileSync(outPath, buf);
  console.log(`Saved ${outPath} (${img.mime_type}, ${buf.length} bytes)`);
}

main().catch((err) => {
  console.error('Logo generation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
