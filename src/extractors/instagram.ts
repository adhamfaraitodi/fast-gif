import {
  DISCORD_CRAWLER_UA,
  type InstagramEndpoints,
  MAX_UPLOAD_ATTACHMENTS,
  type TwitterMedia,
} from "../media";
import { parseOgpMediaMeta, resolveMediaRedirect } from "./ogp";

const IG_SHARE_PATH_REGEX = /^\/share\/(?:reels?|p)\/[A-Za-z0-9_-]+/i;
const IG_POST_PATH_REGEX =
  /^\/(?:(?!share\/)[A-Za-z0-9._]+\/)?(reels?|p)\/([A-Za-z0-9_-]+)/i;
const IG_BLOCKED_HOST_REGEX = /(?:^|\.)instagram\.com$/i;

interface InstagramTarget {
  kind: "reel" | "post";
  code: string;
  imgIndex?: number;
}

async function parseInstagramTarget(igUrl: string): Promise<InstagramTarget | null> {
  try {
    let parsed = new URL(igUrl);
    const rawIdx = Number.parseInt(parsed.searchParams.get("img_index") ?? "", 10);
    const imgIndex = Number.isFinite(rawIdx) && rawIdx >= 1 ? rawIdx : undefined;

    if (IG_SHARE_PATH_REGEX.test(parsed.pathname)) {
      const res = await fetch(igUrl, {
        redirect: "manual",
        headers: { "User-Agent": DISCORD_CRAWLER_UA },
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel();
      const loc = res.headers.get("location");
      if (!loc) return null;
      parsed = new URL(loc, igUrl);
    }

    const match = parsed.pathname.match(IG_POST_PATH_REGEX);
    if (!match?.[1] || !match[2]) return null;
    const kind = match[1].toLowerCase() === "p" ? "post" : "reel";
    return { kind, code: match[2], ...(imgIndex ? { imgIndex } : {}) };
  } catch {
    return null;
  }
}

export async function fetchInstagramMedia(
  igUrl: string,
  endpoints: InstagramEndpoints = {}
): Promise<TwitterMedia[]> {
  const target = await parseInstagramTarget(igUrl);
  if (!target) return [];

  const primaryBase = (
    endpoints.primaryBaseUrl ??
    process.env.IG_PRIMARY_URL ??
    "https://www.uuinstagram.com"
  ).replace(/\/$/, "");
  const fallbackBase = (
    endpoints.fallbackBaseUrl ??
    process.env.IG_FALLBACK_URL ??
    "https://eeinstagram.com"
  ).replace(/\/$/, "");
  const directBase = (
    endpoints.directReelBaseUrl ??
    process.env.IG_DIRECT_URL ??
    "https://hhinstagram.com"
  ).replace(/\/$/, "");

  if (target.kind === "reel") {
    const candidates = [
      `${primaryBase}/videos/${target.code}/1`,
      `${fallbackBase}/videos/${target.code}/1?audio=1`,
      `${directBase}/reel/${target.code}`,
    ];
    for (const candidate of candidates) {
      const resolved = await resolveMediaRedirect(
        candidate,
        IG_BLOCKED_HOST_REGEX,
        true
      );
      if (resolved) {
        return [{ url: resolved, isGif: false, isImage: false }];
      }
    }
    return [];
  }

  // /p/{code}: inspect InstaFix OGP tags (single photo, multi-slide carousel, & video posts)
  const postBases = [...new Set([primaryBase, fallbackBase])];
  let sawUnresolvedVideo = false;
  for (const base of postBases) {
    try {
      const res = await fetch(`${base}/p/${target.code}`, {
        redirect: "manual",
        headers: { "User-Agent": DISCORD_CRAWLER_UA },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await res.body?.cancel();
        continue;
      }
      const html = await res.text();
      let items = parseOgpMediaMeta(html, base);
      if (items.length === 0) continue;

      if (target.imgIndex !== undefined) {
        const picked = items[target.imgIndex - 1];
        items = picked ? [picked] : items.slice(0, 1);
      } else {
        items = items.slice(0, MAX_UPLOAD_ATTACHMENTS);
      }

      const baseHost = new URL(base).hostname.toLowerCase();
      const resolvedList = await Promise.all(
        items.map(async (item): Promise<TwitterMedia | null> => {
          const itemHost = new URL(item.url).hostname.toLowerCase();
          const finalUrl =
            itemHost === baseHost
              ? await resolveMediaRedirect(
                  item.url,
                  IG_BLOCKED_HOST_REGEX,
                  !item.isImage
                )
              : item.url;
          if (!finalUrl) {
            if (!item.isImage) sawUnresolvedVideo = true;
            return null;
          }
          return { url: finalUrl, isGif: false, isImage: item.isImage };
        })
      );
      const valid = resolvedList.filter((m): m is TwitterMedia => m !== null);
      if (valid.length > 0) return valid;
    } catch {
      // Try next fallback base
    }
  }

  if (sawUnresolvedVideo) {
    const directVideo = await resolveMediaRedirect(
      `${directBase}/reel/${target.code}`,
      IG_BLOCKED_HOST_REGEX,
      true
    );
    if (directVideo) {
      return [{ url: directVideo, isGif: false, isImage: false }];
    }
  }

  return [];
}

export const fetchInstagramReelMedia = fetchInstagramMedia;
