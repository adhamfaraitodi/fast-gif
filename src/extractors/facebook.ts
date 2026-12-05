import {
  DISCORD_CRAWLER_UA,
  FB_CRAWLER_UA,
  MAX_UPLOAD_ATTACHMENTS,
  type TwitterMedia,
} from "../media";
import { parseOgpMediaMeta } from "./ogp";

export async function fetchFacebookMedia(
  fbUrl: string,
  facebedBaseUrl = process.env.FACEBED_URL ?? "https://www.facebed.com",
  resolveShortlink = false
): Promise<TwitterMedia[]> {
  try {
    let parsed = new URL(fbUrl);
    const host = parsed.hostname.toLowerCase();

    if (resolveShortlink || /(?:^|\.)fb\.watch$/.test(host)) {
      const shortRes = await fetch(fbUrl, {
        redirect: "manual",
        headers: { "User-Agent": FB_CRAWLER_UA },
        signal: AbortSignal.timeout(10_000),
      });
      await shortRes.body?.cancel();
      const loc = shortRes.headers.get("location");
      if (!loc) return [];
      parsed = new URL(loc, fbUrl);
    }

    const base = facebedBaseUrl.replace(/\/$/, "");
    const res = await fetch(`${base}${parsed.pathname}${parsed.search}`, {
      redirect: "manual",
      headers: { "User-Agent": DISCORD_CRAWLER_UA },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return [];
    }

    const html = await res.text();
    const items = parseOgpMediaMeta(html, base).slice(
      0,
      MAX_UPLOAD_ATTACHMENTS
    );
    return items.map((item) => ({
      url: item.url,
      isGif: false,
      isImage: item.isImage,
    }));
  } catch {
    return [];
  }
}
