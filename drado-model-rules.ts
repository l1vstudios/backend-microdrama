export type ModelFamily = 'sdxl-flux' | 'gemini-imagen' | 'dalle' | 'general';

export function detectModelFamily(modelId: string): ModelFamily {
  const lower = (modelId || '').toLowerCase();
  if (/sdxl|flux|diffusion|horde|juggernaut|pony|deliberate|dreamshaper|realism|analog/i.test(lower)) {
    return 'sdxl-flux';
  }
  if (/gemini|imagen|antigravity/i.test(lower)) {
    return 'gemini-imagen';
  }
  if (/dall|openai|gpt/i.test(lower)) {
    return 'dalle';
  }
  return 'general';
}

export function extractCoreVisualTraits(rawPrompt: string, maxLen = 250): string {
  if (!rawPrompt) return '';
  const cleaned = rawPrompt
    .replace(/^ {0,3}```[^\n]*\n?/gm, '')
    .replace(/^ {0,3}```$/gm, '')
    .replace(/^#{1,6}\s+[^\n]*\n?/gm, '')
    .replace(/\b(?:COPY START|COPY END|NANO BANANA PRO|IMAGE KEYFRAME|CHARACTER MASTER)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const sentences = cleaned.split(/(?<=[.?!])\s+/);
  const visualSentences: string[] = [];
  let currentLen = 0;

  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (
      /hair|skin|eyes|face|wear|jacket|coat|shirt|dress|pants|trousers|sweater|scarf|age|years old|indonesian|build|expression|height/i.test(
        trimmed
      ) ||
      visualSentences.length === 0
    ) {
      if (currentLen + trimmed.length <= maxLen) {
        visualSentences.push(trimmed);
        currentLen += trimmed.length + 1;
      }
    }
  }

  const result = visualSentences.length ? visualSentences.join(' ') : cleaned.slice(0, maxLen);
  return result.length > maxLen ? result.slice(0, maxLen).replace(/\s+\S*$/, '') : result;
}

export function buildModelAdaptedPrompt(options: {
  modelId: string;
  prompt: string;
  references?: { assetId: string; prompt: string }[];
  isAnimePreset?: boolean;
}): string {
  const family = detectModelFamily(options.modelId);
  const isAnime = Boolean(options.isAnimePreset);

  const cleanMainPrompt = options.prompt
    .replace(/^ {0,3}```[^\n]*\n?/gm, '')
    .replace(/^ {0,3}```$/gm, '')
    .replace(/^#{1,6}\s+[^\n]*\n?/gm, '')
    .replace(/\b(?:COPY START|COPY END)\b/gi, '')
    .trim();

  if (family === 'sdxl-flux') {
    // SDXL / Stable Diffusion / Flux / AIHorde rules:
    // Limit: strictly below 1500 chars (Horde limit is 7000 chars with replacement filter)
    const budgetedMain = cleanMainPrompt.length > 700
      ? cleanMainPrompt.slice(0, 700).replace(/\s+\S*$/, '')
      : cleanMainPrompt;

    const charTraits: string[] = [];
    if (options.references) {
      for (const ref of options.references) {
        const trait = extractCoreVisualTraits(ref.prompt, 160);
        if (trait) charTraits.push(`${ref.assetId}: ${trait}`);
      }
    }

    const antiAnime = isAnime
      ? ''
      : 'photorealistic film still, 35mm photography, natural human skin texture, authentic live-action drama. Negative: anime, cartoon, 2d, 3d cgi render, illustration, drawing, doll-like';

    const parts = [budgetedMain];
    if (charTraits.length > 0) parts.push(`Character traits: ${charTraits.join('; ')}`);
    if (antiAnime) parts.push(antiAnime);

    let combined = parts.join(', ');
    if (combined.length > 1400) {
      combined = combined.slice(0, 1400).replace(/,[^,]*$/, '');
    }
    return combined;
  }

  if (family === 'gemini-imagen') {
    // Gemini / Imagen natural language rules:
    // Limit: max 3000 chars
    const budgetedMain = cleanMainPrompt.length > 1600
      ? cleanMainPrompt.slice(0, 1600).replace(/\s+\S*$/, '')
      : cleanMainPrompt;

    const refBlocks: string[] = [];
    if (options.references) {
      for (const ref of options.references) {
        const trait = extractCoreVisualTraits(ref.prompt, 350);
        if (trait) refBlocks.push(`[Character Reference ${ref.assetId}]: ${trait}`);
      }
    }

    const antiAnimeLock = isAnime
      ? ''
      : `\n\nVISUAL STYLE & CONTINUITY LOCK:
- Real live-action cinematic drama still, 35mm film photography, authentic natural human skin texture, physical lighting.
- Maintain exact facial structure, hair silhouette, wardrobe colors, and materials matching the master character.
- Strictly forbidden / Negative constraints: NO anime, NO manga, NO cartoon, NO 2D animation, NO comic art, NO stylized illustration, NO 3D render, NO plastic CGI, NO doll-like skin.`;

    let combined = budgetedMain;
    if (refBlocks.length > 0) {
      combined += `\n\nCHARACTER CONTINUITY REFERENCES:\n${refBlocks.join('\n\n')}`;
    }
    combined += antiAnimeLock;

    if (combined.length > 3000) {
      combined = combined.slice(0, 3000).replace(/\n[^\n]*$/, '');
    }
    return combined;
  }

  if (family === 'dalle') {
    // DALL-E 3 rules:
    // Limit: max 3000 chars (DALL-E limit is 4000)
    const budgetedMain = cleanMainPrompt.length > 1600
      ? cleanMainPrompt.slice(0, 1600).replace(/\s+\S*$/, '')
      : cleanMainPrompt;

    const refBlocks: string[] = [];
    if (options.references) {
      for (const ref of options.references) {
        const trait = extractCoreVisualTraits(ref.prompt, 300);
        if (trait) refBlocks.push(`Character ${ref.assetId}: ${trait}`);
      }
    }

    const antiAnime = isAnime
      ? ''
      : ' Real live-action photograph from an authentic Indonesian drama, 35mm film still, natural human skin texture. Do not render as cartoon, anime, 3D, or illustration.';

    let combined = budgetedMain;
    if (refBlocks.length > 0) {
      combined += ` Reference details: ${refBlocks.join('. ')}.`;
    }
    combined += antiAnime;

    if (combined.length > 3000) {
      combined = combined.slice(0, 3000).replace(/\s+\S*$/, '');
    }
    return combined;
  }

  // General fallback:
  const budgetedMain = cleanMainPrompt.length > 1200
    ? cleanMainPrompt.slice(0, 1200).replace(/\s+\S*$/, '')
    : cleanMainPrompt;

  const charTraits: string[] = [];
  if (options.references) {
    for (const ref of options.references) {
      const trait = extractCoreVisualTraits(ref.prompt, 200);
      if (trait) charTraits.push(`[${ref.assetId}]: ${trait}`);
    }
  }

  const styleText = isAnime
    ? ''
    : ' Real live-action cinematic film still, authentic skin texture. No anime, no cartoon, no 3D render.';

  let combined = budgetedMain;
  if (charTraits.length > 0) {
    combined += `\n\nCharacters: ${charTraits.join(' ')}`;
  }
  combined += `\n\nStyle: ${styleText}`;

  if (combined.length > 2000) {
    combined = combined.slice(0, 2000).replace(/\s+\S*$/, '');
  }
  return combined;
}
