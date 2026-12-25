import { describe, expect, it } from 'vite-plus/test';
import type { GeminiModelInfo, OccasionItem } from '../types/ipc';
import {
  buildSuggestedExportFilename,
  computeLockedDimensions,
  computeLongestEdgeDimensions,
  filterModelsForRole,
  findFormatPreset,
  FORMAT_PRESETS,
  formatChatContentForDisplay,
  formatErrorMessage,
  formatFileSize,
  groupFormats,
  groupOccasions,
  isExcludedModel,
  isModelRecommendedForChat,
  isModelRecommendedForImage,
  isSupportedImageFile,
  isUpscalingExport,
  parseAspectRatio,
  pickPreferredModelId,
  resolveExportPresetDimensions,
  stripModelPrefix,
} from './formatHelpers';

describe('FORMAT_PRESETS', () => {
  it('contains 9 digital ratios and 6 DIN print aliases', () => {
    const grouped = groupFormats(FORMAT_PRESETS);
    expect(grouped.digital).toHaveLength(9);
    expect(grouped.print).toHaveLength(6);
    expect(FORMAT_PRESETS).toHaveLength(15);
  });

  it('maps DIN print aliases to Gemini ratios with 300 DPI defaults', () => {
    const a5Portrait = findFormatPreset('a5_portrait');
    expect(a5Portrait.aspectRatio).toBe('2:3');
    expect(a5Portrait.recommendedWidth).toBe(1748);
    expect(a5Portrait.recommendedHeight).toBe(2480);

    const a4Landscape = findFormatPreset('a4_landscape');
    expect(a4Landscape.aspectRatio).toBe('3:2');
    expect(a4Landscape.recommendedWidth).toBe(3508);
    expect(a4Landscape.recommendedHeight).toBe(2480);
  });

  it('falls back to 3:4 for unknown format ids', () => {
    expect(findFormatPreset('unknown-format').id).toBe('3:4');
  });
});

describe('dimension math', () => {
  it('parses valid aspect ratios and guards invalid strings', () => {
    expect(parseAspectRatio('3:4')).toBeCloseTo(0.75);
    expect(parseAspectRatio('16:9')).toBeCloseTo(16 / 9);
    expect(parseAspectRatio('invalid')).toBeCloseTo(0.75);
  });

  it('keeps aspect ratio locked when width or height changes', () => {
    expect(computeLockedDimensions(1000, 1500, 'width', 2000, true, 1500)).toEqual({
      width: 2000,
      height: 3000,
    });
    expect(computeLockedDimensions(1000, 1500, 'height', 900, true, 1000)).toEqual({
      width: 600,
      height: 900,
    });
  });

  it('clamps dimensions between 64 and 8192', () => {
    expect(computeLockedDimensions(1024, 1024, 'width', 10, false, 99999)).toEqual({
      width: 64,
      height: 8192,
    });
  });

  it('scales by longest edge preserving orientation', () => {
    expect(computeLongestEdgeDimensions(1024, 1536, 1024)).toEqual({
      width: 683,
      height: 1024,
    });
    expect(computeLongestEdgeDimensions(1600, 1000, 800)).toEqual({
      width: 800,
      height: 500,
    });
  });

  it('resolves print export presets respecting landscape vs portrait', () => {
    expect(resolveExportPresetDimensions('print_a5', 1000, 1500)).toEqual({
      width: 1748,
      height: 2480,
    });
    expect(resolveExportPresetDimensions('print_a5', 1500, 1000)).toEqual({
      width: 2480,
      height: 1748,
    });
  });

  it('detects when export target exceeds source resolution', () => {
    expect(isUpscalingExport(2048, 2048, 1024, 1024)).toBe(true);
    expect(isUpscalingExport(1024, 1024, 1024, 1024)).toBe(false);
    expect(isUpscalingExport(800, 600, 1024, 1024)).toBe(false);
  });
});

describe('filenames and formatting', () => {
  it('builds sanitized export filenames', () => {
    expect(buildSuggestedExportFilename("Oma's Verjaardag!", 'a5_portrait', '1K', 'webp')).toBe(
      'oma-s-verjaardag-a5_portrait-1k.webp',
    );
  });

  it('formats file sizes in Dutch locale', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1536)).toBe('1,5 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2,00 MB');
  });

  it('formats AppError and generic errors cleanly', () => {
    expect(
      formatErrorMessage({
        code: 'API_KEY_MISSING',
        message: 'Stel eerst je Gemini API-key in bij Instellingen.',
        retryable: false,
      }),
    ).toBe('Stel eerst je Gemini API-key in bij Instellingen.');
    expect(formatErrorMessage(new Error('Boom'))).toBe('Boom');
    expect(formatErrorMessage(null, 'Fallback')).toBe('Fallback');
  });

  it('validates supported image uploads', () => {
    expect(isSupportedImageFile({ name: 'foto.png', type: 'image/png' })).toBe(true);
    expect(isSupportedImageFile({ name: 'foto.JPG', type: '' })).toBe(true);
    expect(isSupportedImageFile({ name: 'foto.webp', type: 'image/webp' })).toBe(true);
    expect(isSupportedImageFile({ name: 'doc.pdf', type: 'application/pdf' })).toBe(false);
  });
});

describe('model filters and grouping', () => {
  const models: GeminiModelInfo[] = [
    {
      id: 'models/gemini-2.5-flash',
      displayName: 'Gemini 2.5 Flash',
      description: 'Fast chat model',
      supportedActions: ['generateContent'],
      isRecommendedChat: true,
      isRecommendedImage: false,
      prefersInteractionsApi: false,
      inputTokenLimit: 1000000,
      outputTokenLimit: 8192,
    },
    {
      id: 'models/gemini-nano-banana-3',
      displayName: 'Nano Banana 3 Image',
      description: 'Image generation model',
      supportedActions: ['generateContent'],
      isRecommendedChat: false,
      isRecommendedImage: true,
      prefersInteractionsApi: true,
      inputTokenLimit: 32000,
      outputTokenLimit: 8192,
    },
    {
      id: 'models/text-embedding-004',
      displayName: 'Text Embedding 004',
      description: 'Embeddings only',
      supportedActions: ['embedContent'],
      isRecommendedChat: false,
      isRecommendedImage: false,
      prefersInteractionsApi: false,
      inputTokenLimit: 2048,
      outputTokenLimit: null,
    },
  ];

  it('filters chat and image models when showAll is false', () => {
    expect(filterModelsForRole(models, 'chat', false).map((m) => m.id)).toEqual([
      'models/gemini-2.5-flash',
    ]);
    expect(filterModelsForRole(models, 'image', false).map((m) => m.id)).toEqual([
      'models/gemini-nano-banana-3',
    ]);
    expect(filterModelsForRole(models, 'chat', true)).toHaveLength(3);
  });

  it('picks preferred model ids cleanly', () => {
    expect(pickPreferredModelId(models, 'chat', null)).toBe('models/gemini-2.5-flash');
    expect(pickPreferredModelId(models, 'image', null)).toBe('models/gemini-nano-banana-3');
    expect(pickPreferredModelId(models, 'chat', 'models/text-embedding-004')).toBe(
      'models/text-embedding-004',
    );
    expect(stripModelPrefix('models/gemini-2.5-flash')).toBe('gemini-2.5-flash');
  });

  it('excludes specialized non-chat and non-card-image models from recommendations and auto-pick', () => {
    const makeModel = (id: string, displayName: string, description = ''): GeminiModelInfo => ({
      id,
      displayName,
      description,
      supportedActions: ['generateContent'],
      isRecommendedChat: true,
      isRecommendedImage: true,
      prefersInteractionsApi: false,
      inputTokenLimit: 8192,
      outputTokenLimit: 4096,
    });

    const excluded = [
      makeModel('models/gemini-omni-flash-preview', 'Gemini Omni Flash Preview'),
      makeModel('models/gemini-robotics-er-2-preview', 'Gemini Robotics-ER 2 Preview'),
      makeModel(
        'models/gemini-robotics-er-2-streaming-preview',
        'Gemini Robotics-ER 2 Streaming Preview',
      ),
      makeModel('models/gemini-transcribe-1', 'Gemini Transcribe 1'),
      makeModel('models/gemini-transcribe-live-1', 'Gemini Transcribe Live 1'),
      makeModel('models/genie-4', 'Genie 4', 'World generation model'),
      makeModel('models/lyria-3-pro-preview', 'Lyria 3 Pro Preview'),
      makeModel('models/lyria-4', 'Lyria 4'),
      makeModel('models/gemini-4-live', 'Gemini 4 Live'),
      makeModel('models/gemini-realtime', 'Gemini Realtime'),
      makeModel('models/gemini-bidi-preview', 'Gemini Bidi Preview'),
      makeModel('models/gemini-2.5-flash-tts', 'Gemini TTS'),
      makeModel('models/text-embedding-004', 'Text Embedding 004'),
      makeModel('models/veo-3', 'Veo 3', 'Video generation model'),
      makeModel('models/computer-use-preview', 'Computer Use Preview'),
      makeModel('models/deep-research-pro', 'Deep Research Pro'),
    ];

    for (const model of excluded) {
      expect(isExcludedModel(model), model.id).toBe(true);
      expect(isModelRecommendedForChat(model), model.id).toBe(false);
      expect(isModelRecommendedForImage(model), model.id).toBe(false);
    }

    expect(pickPreferredModelId(excluded, 'chat', null)).toBeNull();
    expect(pickPreferredModelId(excluded, 'image', null)).toBeNull();
  });

  it('keeps legitimate chat and image models recommended', () => {
    const chatModel: GeminiModelInfo = {
      id: 'models/gemma-4-31b-it',
      displayName: 'Gemma 4 31B IT',
      description: 'General chat model',
      supportedActions: ['generateContent'],
      isRecommendedChat: true,
      isRecommendedImage: false,
      prefersInteractionsApi: false,
      inputTokenLimit: 32000,
      outputTokenLimit: 8192,
    };
    const imageModel: GeminiModelInfo = {
      id: 'models/gemini-nano-banana-3',
      displayName: 'Nano Banana 3',
      description: 'Image generation model',
      supportedActions: ['generateContent'],
      isRecommendedChat: false,
      isRecommendedImage: true,
      prefersInteractionsApi: true,
      inputTokenLimit: 32000,
      outputTokenLimit: 8192,
    };

    expect(isExcludedModel(chatModel)).toBe(false);
    expect(isModelRecommendedForChat(chatModel)).toBe(true);
    expect(isModelRecommendedForImage(chatModel)).toBe(false);

    expect(isExcludedModel(imageModel)).toBe(false);
    expect(isModelRecommendedForImage(imageModel)).toBe(true);
    expect(isModelRecommendedForChat(imageModel)).toBe(false);
  });

  it('groups occasions into feestdagen, levensgebeurtenissen, and vrij', () => {
    const sample: OccasionItem[] = [
      {
        id: 'kerst',
        label: 'Kerstmis',
        group: 'feestdagen',
        mood: 'warm',
        symbols: [],
        promptInstructions: '',
        avoid: [],
      },
      {
        id: 'verjaardag',
        label: 'Verjaardag',
        group: 'levensgebeurtenissen',
        mood: 'feestelijk',
        symbols: [],
        promptInstructions: '',
        avoid: [],
      },
      {
        id: 'custom',
        label: 'Vrije keuze',
        group: 'vrij',
        mood: '',
        symbols: [],
        promptInstructions: '',
        avoid: [],
      },
    ];
    const grouped = groupOccasions(sample);
    expect(grouped.feestdagen).toHaveLength(1);
    expect(grouped.levensgebeurtenissen).toHaveLength(1);
    expect(grouped.vrij).toHaveLength(1);
  });
});

describe('formatChatContentForDisplay', () => {
  it('formats raw Dutch structured JSON into readable numbered prose', () => {
    const raw = JSON.stringify({
      inleiding: 'Wat een leuk idee voor een kerstkaart!',
      vragen: [
        'Welke kleuren wil je in de achtergrond?',
        { vraag: 'Moet de sneeuw subtiel vallen?' },
      ],
      afsluiting: 'Of klik meteen op Direct genereren.',
    });
    const result = formatChatContentForDisplay(raw);
    expect(result).toBe(
      'Wat een leuk idee voor een kerstkaart!\n\n1. Welke kleuren wil je in de achtergrond?\n2. Moet de sneeuw subtiel vallen?\n\nOf klik meteen op Direct genereren.',
    );
    expect(result).not.toContain('{');
    expect(result).not.toContain('inleiding');
  });

  it('formats fenced JSON with reply/antwoord/intro/questions shapes', () => {
    const fenced = '```json\n{"reply":"Ik pas het licht aan."}\n```';
    expect(formatChatContentForDisplay(fenced)).toBe('Ik pas het licht aan.');

    const englishShape = JSON.stringify({
      intro: 'Even een paar korte vragen:',
      questions: ['Meer contrast?', 'Warmere tinten?'],
      closing: 'Laat het maar weten!',
    });
    expect(formatChatContentForDisplay(englishShape)).toBe(
      'Even een paar korte vragen:\n\n1. Meer contrast?\n2. Warmere tinten?\n\nLaat het maar weten!',
    );
  });

  it('returns plain non-JSON text unchanged', () => {
    const plain = 'Je kaartje staat op het canvas! Klik erop om verder te itereren.';
    expect(formatChatContentForDisplay(plain)).toBe(plain);
    expect(formatChatContentForDisplay('{ invalid json')).toBe('{ invalid json');
  });
});
