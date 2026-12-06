import { TWITTER_HOST_REGEX, type TwitterMedia, resolveFxGifUrl } from "../media";
import { fetchFacebookMedia } from "./facebook";
import { fetchInstagramMedia, fetchInstagramReelMedia } from "./instagram";
import { fetchTikTokMedia } from "./tiktok";
import { fetchTwitterMedia } from "./twitter";

export {
  fetchFacebookMedia,
  fetchInstagramMedia,
  fetchInstagramReelMedia,
  fetchTikTokMedia,
  fetchTwitterMedia,
};

export async function fetchMediaFromUrl(
  rawUrl: string
): Promise<TwitterMedia[]> {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host === "gif.fxtwitter.com") {
      return resolveFxGifUrl(rawUrl);
    }
    if (TWITTER_HOST_REGEX.test(host)) {
      return fetchTwitterMedia(rawUrl);
    }
    if (/(?:^|\.)tiktok\.com$/.test(host)) {
      return fetchTikTokMedia(rawUrl);
    }
    if (/(?:^|\.)instagram\.com$/.test(host)) {
      return fetchInstagramMedia(rawUrl);
    }
    if (/(?:^|\.)(?:facebook\.com|fb\.watch)$/.test(host)) {
      return fetchFacebookMedia(rawUrl);
    }
  } catch {
    return [];
  }
  return [];
}
