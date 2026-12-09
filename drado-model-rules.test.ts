import { describe, expect, test } from 'bun:test';
import { buildModelAdaptedPrompt, detectModelFamily, extractCoreVisualTraits } from './drado-model-rules';

describe('drado-model-rules', () => {
  test('detects model family correctly', () => {
    expect(detectModelFamily('aihorde/SDXL 1.0')).toBe('sdxl-flux');
    expect(detectModelFamily('aihorde/Flux.1-Schnell fp8 (Compact)')).toBe('sdxl-flux');
    expect(detectModelFamily('aihorde/Juggernaut XL')).toBe('sdxl-flux');
    expect(detectModelFamily('antigravity/gemini-3.1-flash-image')).toBe('gemini-imagen');
    expect(detectModelFamily('gemini-3-pro-image')).toBe('gemini-imagen');
    expect(detectModelFamily('dall-e-3')).toBe('dalle');
    expect(detectModelFamily('custom-model-x')).toBe('general');
  });

  test('extractCoreVisualTraits extracts sentences with visual details and limits length', () => {
    const raw = `
      ### NANO BANANA PRO
      \`\`\`text
      Rania is an Indonesian woman, 28 years old. She has shoulder-length wavy black hair and warm brown eyes.
      She is wearing an olive-green trench coat over a cream knit sweater.
      The plot is about a murder mystery in Jakarta that spans multiple decades and secret societies.
      \`\`\`
    `;
    const traits = extractCoreVisualTraits(raw, 200);
    expect(traits).toContain('wavy black hair');
    expect(traits).toContain('olive-green trench coat');
    expect(traits.length).toBeLessThanOrEqual(200);
  });

  test('SDXL models keep prompt strictly below 1400 chars even with huge input', () => {
    const hugePrompt = 'A majestic woman standing by the window. '.repeat(100);
    const hugeRef = 'Detailed character backstory and visual sheet. '.repeat(100);

    const adapted = buildModelAdaptedPrompt({
      modelId: 'aihorde/SDXL 1.0',
      prompt: hugePrompt,
      references: [
        { assetId: 'CHAR_RANIA_01', prompt: hugeRef },
        { assetId: 'CHAR_DANU_01', prompt: hugeRef },
      ],
      isAnimePreset: false,
    });

    expect(adapted.length).toBeLessThanOrEqual(1400);
    expect(adapted).toContain('photorealistic film still');
    expect(adapted).toContain('Negative: anime');
  });

  test('Gemini models format natural language blocks within 3000 chars', () => {
    const prompt = 'Close up of @CHAR_RANIA_01 looking surprised';
    const ref = 'Rania, 28yo Indonesian woman, wavy hair, trench coat.';

    const adapted = buildModelAdaptedPrompt({
      modelId: 'antigravity/gemini-3.1-flash-image',
      prompt,
      references: [{ assetId: 'CHAR_RANIA_01', prompt: ref }],
      isAnimePreset: false,
    });

    expect(adapted).toContain('[Character Reference CHAR_RANIA_01]');
    expect(adapted).toContain('VISUAL STYLE & CONTINUITY LOCK');
    expect(adapted).toContain('NO anime');
    expect(adapted.length).toBeLessThanOrEqual(3000);
  });

  test('Anime preset omits anti-anime constraints', () => {
    const adapted = buildModelAdaptedPrompt({
      modelId: 'aihorde/SDXL 1.0',
      prompt: 'A girl smiling',
      isAnimePreset: true,
    });

    expect(adapted).not.toContain('Negative: anime');
  });
});
