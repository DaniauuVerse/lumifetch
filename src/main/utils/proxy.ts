import { execFileSync } from 'node:child_process';

let cachedProxy: { value: string; expiresAt: number } | null = null;

const DOMESTIC_PLATFORMS = new Set([
  'bilibili',
  'douyin',
  'xiaohongshu',
  'weibo',
  'kuaishou',
  'netease',
  'qqmusic',
  'bilibili_audio',
]);

const DOMESTIC_HOST_SUFFIXES = [
  'bilibili.com',
  'b23.tv',
  'bili2233.cn',
  'bilivideo.com',
  'hdslb.com',
  'douyin.com',
  'iesdouyin.com',
  'douyinvod.com',
  'douyinpic.com',
  'snssdk.com',
  'bytecdn.cn',
  'zjcdn.com',
  'amemv.com',
  'xiaohongshu.com',
  'xhslink.com',
  'xhscdn.com',
  'weibo.com',
  'weibo.cn',
  't.cn',
  'kuaishou.com',
  'chenzhongtech.com',
  '163.com',
  '163cn.tv',
  '163cn.link',
  '126.net',
  'qq.com',
  'gtimg.cn',
];

export function isDomesticPlatform(platform?: string | null): boolean {
  return Boolean(platform && DOMESTIC_PLATFORMS.has(platform.toLowerCase()));
}

export function isDomesticUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return DOMESTIC_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function normalizeProxyAddress(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-z0-9+.-]+:\/\//i.test(trimmed)) return trimmed;
  // Windows ProxyServer can be "http=127.0.0.1:7890;https=127.0.0.1:7890" or "127.0.0.1:7890"
  if (trimmed.includes('=')) {
    const entries = trimmed.split(';').map((s) => s.trim()).filter(Boolean);
    const pick =
      entries.find((e) => /^https=/i.test(e)) ||
      entries.find((e) => /^http=/i.test(e)) ||
      entries.find((e) => /^socks=/i.test(e)) ||
      entries[0];
    if (!pick) return '';
    const idx = pick.indexOf('=');
    const proto = pick.slice(0, idx).toLowerCase();
    const addr = pick.slice(idx + 1).trim();
    if (!addr) return '';
    if (proto.startsWith('socks')) return `socks5://${addr}`;
    return `http://${addr}`;
  }
  return `http://${trimmed}`;
}

export function getSystemProxyUrl(): string {
  const now = Date.now();
  if (cachedProxy && now < cachedProxy.expiresAt) {
    return cachedProxy.value;
  }

  let detected =
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    process.env.https_proxy ||
    process.env.http_proxy ||
    '';

  if (!detected && process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 },
      );
      const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(out);
      if (enabled) {
        const serverMatch = out.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
        if (serverMatch?.[1]) {
          detected = normalizeProxyAddress(serverMatch[1]);
        }
      }
    } catch {
      // Ignore registry query failures
    }
  } else if (detected) {
    detected = normalizeProxyAddress(detected);
  }

  cachedProxy = { value: detected, expiresAt: now + 15_000 };
  return detected;
}

/**
 * Resolve effective proxy URL.
 * - Explicit user-configured proxy is respected as-is.
 * - Auto-detected Windows system proxy is ONLY applied to overseas/non-domestic platforms,
 *   never forced onto domestic platforms (Bilibili/Douyin/Xiaohongshu/Weibo/Kuaishou/NetEase/QQ)
 *   where overseas proxy IPs trigger login walls or anti-bot checks.
 */
export function resolveEffectiveProxyUrl(
  configuredProxy?: string | null,
  platformOrUrl?: string | null,
): string {
  const manual = configuredProxy?.trim();
  if (manual) return normalizeProxyAddress(manual);
  if (isDomesticPlatform(platformOrUrl) || isDomesticUrl(platformOrUrl)) {
    return '';
  }
  return getSystemProxyUrl();
}

export async function smartFetch(input: string, init?: RequestInit): Promise<Response> {
  // Always fetch domestic Chinese hosts directly via Node fetch (bypass Windows overseas proxy)
  if (isDomesticUrl(input)) {
    return fetch(input, init);
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron?.app?.isReady?.() && electron?.net?.fetch) {
      return await electron.net.fetch(input, init);
    }
  } catch {
    // Running outside Electron (CLI test harness)
  }
  return fetch(input, init);
}
