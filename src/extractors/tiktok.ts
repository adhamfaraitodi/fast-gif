import {
  TIKTOK_TIMEOUT_MS,
  type TwitterMedia,
  USER_AGENT,
  isHttpUrl,
} from "../media";

interface TikWmResponse {
  code?: number;
  msg?: string;
  data?: {
    play?: string;
    duration?: number;
    images?: string[];
  };
}

export async function fetchTikTokMedia(
  tiktokUrl: string,
  apiBaseUrl = process.env.TIKWM_API_URL ?? "https://www.tikwm.com/api/",
  retryDelayMs = 1_200
): Promise<TwitterMedia[]> {
  const sep = apiBaseUrl.includes("?") ? "&" : "?";
  const endpoint = `${apiBaseUrl}${sep}url=${encodeURIComponent(tiktokUrl)}`;

  // 20s timeout covers TikWM's ~11s mobile-node fallback on restricted web-embeds,
  // plus 1x retry if TikWM's free 1-req/s rate limit is hit.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(endpoint, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIKTOK_TIMEOUT_MS),
      });

      if (res.status === 429) {
        if (attempt === 0) {
          await Bun.sleep(retryDelayMs);
          continue;
        }
        return [];
      }
      if (!res.ok) return [];

      const payload = (await res.json()) as TikWmResponse;
      if (payload.code !== 0 || !payload.data) {
        if (
          attempt === 0 &&
          /limit|busy|too many/i.test(payload.msg ?? "")
        ) {
          await Bun.sleep(retryDelayMs);
          continue;
        }
        return [];
      }

      if (Array.isArray(payload.data.images) && payload.data.images.length > 0) {
        return payload.data.images.filter(isHttpUrl).map((url) => ({
          url,
          isGif: false,
          isImage: true,
        }));
      }

      if (isHttpUrl(payload.data.play)) {
        const duration =
          typeof payload.data.duration === "number" && payload.data.duration > 0
            ? payload.data.duration
            : undefined;
        return [
          {
            url: payload.data.play,
            ...(duration !== undefined ? { duration } : {}),
            isGif: false,
            isImage: false,
          },
        ];
      }
      return [];
    } catch {
      return [];
    }
  }

  return [];
}
