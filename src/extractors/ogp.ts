import { DISCORD_CRAWLER_UA, isHttpUrl } from "../media";

export interface OgpMediaItem {
  url: string;
  isImage: boolean;
  slideKey?: string;
}

export const STATIC_IMAGE_PATH_REGEX = /\.(?:jpe?g|png|webp|bmp|avif)$/i;

/**
 * Parses Open Graph / Twitter Card media `<meta>` tags from embed-fixer HTML
 * (shared by InstaFix and Facebed). Decodes `&amp;` entities and drops poster
 * `og:image` tags when a corresponding video stream exists.
 */
export function parseOgpMediaMeta(html: string, baseUrl: string): OgpMediaItem[] {
  const rawItems: OgpMediaItem[] = [];
  const seen = new Set<string>();
  const videoSlides = new Set<string>();
  let hasAnyVideo = false;

  for (const tagMatch of html.matchAll(/<meta\s+[^>]+>/gi)) {
    const tag = tagMatch[0];
    const key =
      tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
    const rawContent = tag.match(/content=["']([^"']+)["']/i)?.[1]?.trim() ?? "";
    if (!rawContent) continue;
    const content = rawContent.replaceAll("&amp;", "&");

    const isVideoKey =
      key === "og:video" ||
      key === "og:video:secure_url" ||
      key === "twitter:player:stream";
    const isImageKey = key === "og:image" || key === "twitter:image";
    if (!isVideoKey && !isImageKey) continue;

    let resolved: string;
    try {
      resolved = new URL(content, baseUrl).toString();
    } catch {
      continue;
    }
    if (!isHttpUrl(resolved) || seen.has(resolved)) continue;
    seen.add(resolved);

    if (isVideoKey) hasAnyVideo = true;
    const slideIdx = resolved.match(/\/(?:videos|images)\/[^/]+\/(\d+)/i)?.[1];
    if (isVideoKey && slideIdx) videoSlides.add(slideIdx);
    rawItems.push({ url: resolved, isImage: isImageKey, slideKey: slideIdx });
  }

  return rawItems.filter((item) => {
    if (!item.isImage) return true;
    if (item.slideKey) return !videoSlides.has(item.slideKey);
    return !hasAnyVideo;
  });
}

/**
 * Resolves a single `3xx Location` redirect (or direct `200/206 video/*` stream)
 * without buffering media bytes in memory (`Range: bytes=0-0` + immediate cancel).
 */
export async function resolveMediaRedirect(
  candidateUrl: string,
  blockedHostPattern: RegExp,
  expectVideoStream = false
): Promise<string | null> {
  try {
    const res = await fetch(candidateUrl, {
      redirect: "manual",
      headers: { "User-Agent": DISCORD_CRAWLER_UA, Range: "bytes=0-0" },
      signal: AbortSignal.timeout(12_000),
    });
    await res.body?.cancel();

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return null;
      const target = new URL(loc, candidateUrl);
      if (
        isHttpUrl(target.toString()) &&
        !blockedHostPattern.test(target.hostname) &&
        !(expectVideoStream && STATIC_IMAGE_PATH_REGEX.test(target.pathname))
      ) {
        return target.toString();
      }
      return null;
    }

    if (expectVideoStream) {
      const ct = (res.headers.get("content-type") ?? "").toLowerCase();
      if ((res.status === 200 || res.status === 206) && ct.startsWith("video/")) {
        return candidateUrl;
      }
    }
  } catch {
    return null;
  }
  return null;
}
