import { modelSpecValues } from './model-specs.js';

const openAIDurations = [4, 8, 12];
const portraitAndLandscape = ['16:9', '9:16'];
const videoRatios = [...portraitAndLandscape, '1:1', '4:3', '3:4'];
const standardResolutions = ['720p', '1080p'];

export function desktopVideoProfile({ adapter, model, capabilities }) {
  const name = model.toLowerCase().split('/').at(-1);
  const profile = {
    images: 1, videos: 0, audios: 0, lastFrame: false, generateAudio: false,
    references: [], ratios: portraitAndLandscape, resolutions: standardResolutions,
    duration: { options: [4, 6, 8], default: 8 },
  };
  const slot = (enabled, max, role) => ({ enabled, type: 'media-list', min: 0, max: enabled ? max : 0, roles: [role] });
  switch (adapter) {
    case 'openai-videos':
      Object.assign(profile, { resolutions: ['720p'], duration: { options: openAIDurations, default: 8 } });
      break;
    case 'gemini-video':
      profile.images = 3;
      break;
    case 'openai-videos-extended':
      Object.assign(profile, { images: 9, videos: 3, audios: 3, lastFrame: true,
        ratios: videoRatios, resolutions: ['480p', ...standardResolutions], duration: { min: 4, max: 15, default: 5 } });
      break;
    case 'agnes-video': {
      const flash = name === 'agnes-video-2.5-flash';
      Object.assign(profile, { images: flash ? 5 : 8, videos: flash ? 0 : 1, audios: 3, lastFrame: true,
        references: ['image', 'video'], ratios: videoRatios, resolutions: flash ? ['720p'] : standardResolutions,
        duration: { min: 4, max: 12, default: 5 } });
      break;
    }
    case 'seedance-video': {
      const legacy = /seedance[-_.]?1[-_.]?0/i.test(name);
      Object.assign(profile, { images: legacy ? 1 : 9, videos: legacy ? 0 : 3, audios: legacy ? 0 : 3, lastFrame: true,
        references: ['video'], generateAudio: !legacy, ratios: [...videoRatios, '21:9', 'adaptive'],
        resolutions: ['480p', ...standardResolutions], duration: legacy ? { min: 3, max: 12, default: 5 } : { min: 4, max: 15, default: 5 } });
      break;
    }
    case 'wan-video': {
      const legacy = /wanx?[-_]?2[._-][1-6](?!\d)/i.test(name) || name === 'wanx-v1';
      const fixedDuration = /wanx?[-_]?2[._-][12](?!\d)|(?:^|[-_])kf2v(?:$|[-_])|^wanx-v1$/i.test(name);
      const pairedLegacy = /(?:^|[-_])kf2v(?:$|[-_])/i.test(name);
      const modern = /wan[-_]?3[._-]0(?!\d)/i.test(name);
      const imageOnly = /(?:^|[-_])(?:i2v|kf2v)(?:$|[-_])/.test(name);
      const referenceOnly = /(?:^|[-_])r2v(?:$|[-_])/.test(name);
      Object.assign(profile, { images: imageOnly ? 1 : 5, videos: pairedLegacy || (legacy && imageOnly) ? 0 : 3, audios: legacy ? (referenceOnly || pairedLegacy ? 0 : 1) : 3,
        lastFrame: pairedLegacy || (!legacy && !referenceOnly), references: legacy ? ['image', 'video'] : ['video'],
        generateAudio: modern || /wan2\.6-(?:i2v|r2v)-flash/.test(name), ratios: videoRatios,
        duration: { options: fixedDuration ? [5] : [5, 10, 15], default: 5 } });
      break;
    }
    case 'kling-video':
      Object.assign(profile, { lastFrame: true, generateAudio: /kling-v(?:2-6|3)/i.test(name),
        ratios: [...portraitAndLandscape, '1:1'], duration: { options: [5, 10], default: 5 } });
      break;
    case 'vidu-video': {
      const q2 = /^viduq2/i.test(name);
      Object.assign(profile, { images: 7, videos: /viduq2-pro/.test(name) ? 2 : 0, lastFrame: true,
        ratios: videoRatios, resolutions: q2 ? standardResolutions : ['720p'],
        duration: q2 ? { min: 1, max: 10, default: 5 } : { options: [4, 8], default: 4 } });
      break;
    }
    case 'minimax-video': {
      const legacy = /[ti]2v[-_]?01/.test(name);
      Object.assign(profile, { lastFrame: !legacy && !/hailuo[-_]?2\.3/.test(name),
        resolutions: legacy ? ['720p'] : ['768p', '1080p'], duration: { options: legacy ? [6] : [6, 10], default: 6 } });
      break;
    }
    case 'grok-video': {
      const legacy = name === 'grok-imagine-video';
      const lite = name === 'grok-imagine-video-1.5-lite';
      Object.assign(profile, { images: lite ? 1 : legacy ? 7 : 14, audios: legacy || lite ? 0 : 3,
        lastFrame: !legacy && !lite, generateAudio: !legacy, ratios: [...videoRatios, '2:3', '3:2'],
        resolutions: ['480p', '720p', ...(!legacy ? ['1080p'] : [])], duration: { min: 1, max: 15, default: 6 } });
      break;
    }
    case 'grok2api-video':
      Object.assign(profile, { images: 8, ratios: [...videoRatios, '2:3', '3:2'], resolutions: ['480p', '720p'], duration: { min: 1, max: 15, default: 6 } });
      break;
  }
  // 模型规格库优先于适配器默认档位（来源与日期见 model-specs.js）。
  const known = modelSpecValues(name);
  if (known) {
    Object.assign(profile, {
      ...(known.referenceImages ? { images: known.referenceImages } : {}),
      ...(known.referenceVideos ? { videos: known.referenceVideos } : {}),
      ...(known.referenceAudios ? { audios: known.referenceAudios } : {}),
      ...(typeof known.generateAudio === 'boolean' ? { generateAudio: known.generateAudio } : {}),
      ...(known.ratios?.length ? { ratios: known.ratios } : {}),
      ...(known.resolutions?.length ? { resolutions: known.resolutions } : {}),
      ...(known.duration ? { duration: { ...known.duration } } : {}),
    });
  }
  const firstFrame = capabilities.includes('image-to-video');
  const references = capabilities.includes('reference-to-video');
  const duration = profile.duration;
  const value = (values, fallback) => ({ enabled: true, type: 'enum', values, default: fallback });
  const bindings = adapter !== 'openai-videos' && adapter !== 'gemini-video';
  return {
    bindings,
    publicReferences: profile.references,
    inputs: {
      firstFrame: slot(firstFrame, 1, 'first_frame'),
      lastFrame: slot(firstFrame && profile.lastFrame, 1, 'last_frame'),
      referenceImages: slot(firstFrame || references, references ? profile.images : 1, 'reference_image'),
      referenceVideos: slot(references && profile.videos > 0, profile.videos, 'reference_video'),
      referenceAudios: slot(references && profile.audios > 0, profile.audios, 'reference_audio'),
    },
    outputs: {
      ratio: value(profile.ratios, '16:9'),
      resolution: value(profile.resolutions, profile.resolutions.includes('720p') ? '720p' : profile.resolutions[0]),
      duration: { enabled: true, type: 'number', min: duration.min ?? duration.options[0], max: duration.max ?? duration.options.at(-1), step: 1, ...duration },
    },
    controls: { generateAudio: { enabled: profile.generateAudio, type: 'boolean', default: profile.generateAudio } },
  };
}
