import type { ExtractedLink, SupportedPlatform } from './types';

const candidateUrlPattern = /https?:\/\/[^\s<>"'“”‘’，。！？、；：]+/giu;
const trailingPunctuationPattern = /[)\]}>,，。！？、；：.!?;:]+$/u;
const zeroWidthPattern = /[\u200B-\u200D\uFEFF]/gu;

const platformHosts: Record<SupportedPlatform, readonly string[]> = {
  douyin: ['douyin.com', 'iesdouyin.com', 'douyinpic.com', 'douyinstatic.com'],
  bilibili: ['bilibili.com', 'b23.tv', 'hdslb.com'],
  x: ['x.com', 'twitter.com', 't.co', 'twimg.com'],
  youtube: ['youtube.com', 'youtu.be', 'ytimg.com'],
};

function isHostInAllowList(hostname: string, root: string): boolean {
  return hostname === root || hostname.endsWith(`.${root}`);
}

export function detectPlatform(url: URL): SupportedPlatform | null {
  const hostname = url.hostname.toLowerCase().replace(/^www\./u, '');

  for (const [platform, hosts] of Object.entries(platformHosts) as [
    SupportedPlatform,
    readonly string[],
  ][]) {
    if (hosts.some((root) => isHostInAllowList(hostname, root))) {
      return platform;
    }
  }

  return null;
}

function normalizeCandidate(raw: string): string | null {
  const candidate = raw
    .replace(zeroWidthPattern, '')
    .replace(trailingPunctuationPattern, '');

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractSupportedLinks(input: string): ExtractedLink[] {
  const seen = new Set<string>();
  const links: ExtractedLink[] = [];

  for (const raw of input.match(candidateUrlPattern) ?? []) {
    const normalized = normalizeCandidate(raw);
    if (!normalized) {
      continue;
    }

    let parsed: URL;
    try {
      parsed = new URL(normalized);
    } catch {
      continue;
    }

    const platform = detectPlatform(parsed);
    if (!platform) {
      continue;
    }

    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    links.push({
      url: normalized,
      platform,
      host: parsed.hostname,
    });
  }

  return links;
}

export function getPlatformLabel(platform: SupportedPlatform): string {
  switch (platform) {
    case 'douyin':
      return '抖音';
    case 'bilibili':
      return '哔哩哔哩';
    case 'x':
      return 'X';
    case 'youtube':
      return 'YouTube';
  }
}

export function getPlatformColor(platform: SupportedPlatform): string {
  switch (platform) {
    case 'douyin':
      return '#25F4EE';
    case 'bilibili':
      return '#00AEEC';
    case 'x':
      return '#111111';
    case 'youtube':
      return '#FF0033';
  }
}
