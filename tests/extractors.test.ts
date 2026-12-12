import { describe, expect, test } from "bun:test";
import {
  fetchFacebookMedia,
  fetchInstagramMedia,
  fetchInstagramReelMedia,
  fetchMediaFromUrl,
  fetchTikTokMedia,
  fetchTwitterMedia,
} from "../src/extractors";

describe("FxTwitter + VxTwitter Multi-Asset Extractor (Video, GIF & Static Image)", () => {
  test("extracts mixed image + video posts across x/fixupx/cunnyx/fixvx, combines main + quoted tweet media, and drops twitter.com in router", async () => {
    let vxCalls = 0;

    const fxServer = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/i/status/101") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [
                  {
                    type: "video",
                    url: "https://video.twimg.com/ext/101.mp4",
                    duration: 22.5,
                  },
                ],
              },
              quote: {
                media: {
                  photos: [{ type: "photo", url: "https://pbs.twimg.com/q.jpg" }],
                },
              },
            },
          });
        }
        if (pathname === "/i/status/102") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                photos: [
                  { type: "photo", url: "https://pbs.twimg.com/media/img102.jpg" },
                ],
              },
            },
          });
        }
        if (pathname === "/i/status/103") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                all: [
                  {
                    type: "video",
                    url: "https://video.twimg.com/ext/multi1.mp4",
                    duration: 12.0,
                  },
                  {
                    type: "photo",
                    url: "https://pbs.twimg.com/media/photo_mid.png",
                  },
                  {
                    type: "gif",
                    url: "https://video.twimg.com/tweet_video/AbC123.mp4",
                    duration: 0,
                  },
                ],
                videos: [
                  {
                    type: "video",
                    url: "https://video.twimg.com/ext/multi1.mp4",
                    duration: 12.0,
                  },
                  {
                    type: "gif",
                    url: "https://video.twimg.com/tweet_video/AbC123.mp4",
                    duration: 0,
                  },
                ],
                photos: [
                  {
                    type: "photo",
                    url: "https://pbs.twimg.com/media/photo_mid.png",
                  },
                ],
              },
            },
          });
        }
        if (pathname === "/i/status/104") {
          return Response.json({
            code: 200,
            tweet: {
              quote: {
                media: {
                  photos: [
                    { type: "photo", url: "https://pbs.twimg.com/media/qt_pic.jpg" },
                  ],
                },
              },
            },
          });
        }
        if (pathname === "/i/status/105") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [{ type: "video", url: "file:///etc/passwd", duration: 4 }],
              },
            },
          });
        }
        if (pathname === "/i/status/106") {
          // Mixed photo + video without media.all or explicit item types, plus transcoded GIF & formats fallback
          return Response.json({
            code: 200,
            tweet: {
              media: {
                photos: [{ url: "https://pbs.twimg.com/media/mix_photo.jpg?name=orig" }],
                videos: [
                  {
                    url: "",
                    duration: 9.5,
                    formats: [
                      {
                        url: "https://video.twimg.com/ext_tw_video/106/pu/pl/hevc.m3u8",
                        container: "m3u8",
                      },
                      {
                        url: "https://video.twimg.com/ext_tw_video/106/pu/vid/720x1280/mix_vid.mp4",
                        container: "mp4",
                      },
                    ],
                  },
                  {
                    type: "gif",
                    url: "https://pbs.twimg.com/tweet_video_thumb/TransGif99.jpg",
                    transcode_url: "https://gif.fxtwitter.com/tweet_video/TransGif99.gif",
                  },
                ],
              },
            },
          });
        }
        return new Response("Upstream error", { status: 502 });
      },
    });

    const vxServer = Bun.serve({
      port: 0,
      fetch(req) {
        vxCalls++;
        const { pathname } = new URL(req.url);
        if (pathname === "/i/status/201") {
          return Response.json({
            media_extended: [
              { type: "image", url: "https://pbs.twimg.com/media/201.jpg" },
              {
                type: "video",
                url: "https://video.twimg.com/ext/201a.mp4",
                duration_millis: 18200,
              },
              {
                type: "video",
                url: "https://video.twimg.com/tweet_video/VxGif201b.mp4",
                duration_millis: 0,
              },
            ],
          });
        }
        if (pathname === "/i/status/202") {
          return Response.json({
            media_extended: [
              { type: "image", url: "https://pbs.twimg.com/media/main202.jpg" },
            ],
            qrt: null,
            qrtURL: "https://twitter.com/other/status/203",
          });
        }
        if (pathname === "/i/status/203") {
          return Response.json({
            media_extended: [
              {
                type: "video",
                url: "https://video.twimg.com/ext/quoted203.mp4",
                duration_millis: 11000,
              },
            ],
          });
        }
        return Response.json({}, { status: 404 });
      },
    });

    try {
      const endpoints = {
        fxBaseUrl: `http://127.0.0.1:${fxServer.port}`,
        vxBaseUrl: `http://127.0.0.1:${vxServer.port}`,
        gifBaseUrl: "https://gif.fxtwitter.com",
      };

      // Main tweet video + Quoted tweet photo -> BOTH returned in order!
      expect(
        await fetchTwitterMedia("https://x.com/u/statuses/101?s=20", endpoints)
      ).toEqual([
        {
          url: "https://video.twimg.com/ext/101.mp4",
          duration: 22.5,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
        {
          url: "https://pbs.twimg.com/q.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
      ]);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/102", endpoints)
      ).toEqual([
        {
          url: "https://pbs.twimg.com/media/img102.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
      ]);
      expect(vxCalls).toBe(0);

      expect(
        await fetchTwitterMedia("https://cunnyx.com/u/status/103/photo/2", endpoints)
      ).toEqual([
        {
          url: "https://video.twimg.com/ext/multi1.mp4",
          duration: 12.0,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
        {
          url: "https://pbs.twimg.com/media/photo_mid.png",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/tweet_video/AbC123.mp4",
          duration: undefined,
          isGif: true,
          isImage: false,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/AbC123.gif",
        },
      ]);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/104", endpoints)
      ).toEqual([
        {
          url: "https://pbs.twimg.com/media/qt_pic.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
      ]);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/105", endpoints)
      ).toEqual([]);

      // Mixed photo + formats-fallback video + transcode_url GIF
      expect(
        await fetchTwitterMedia("https://fixupx.com/u/status/106", endpoints)
      ).toEqual([
        {
          url: "https://video.twimg.com/ext_tw_video/106/pu/vid/720x1280/mix_vid.mp4",
          duration: 9.5,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/tweet_video/TransGif99.mp4",
          duration: undefined,
          isGif: true,
          isImage: false,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/TransGif99.gif",
        },
        {
          url: "https://pbs.twimg.com/media/mix_photo.jpg?name=orig",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
      ]);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/201", endpoints)
      ).toEqual([
        {
          url: "https://pbs.twimg.com/media/201.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/ext/201a.mp4",
          duration: 18.2,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/tweet_video/VxGif201b.mp4",
          duration: undefined,
          isGif: true,
          isImage: false,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/VxGif201b.gif",
        },
      ]);
      expect(vxCalls).toBe(1);

      // VxTwitter fallback combining main photo + quoted video via qrtURL
      expect(
        await fetchTwitterMedia("https://fixvx.com/u/status/202", endpoints)
      ).toEqual([
        {
          url: "https://pbs.twimg.com/media/main202.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/ext/quoted203.mp4",
          duration: 11.0,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
      ]);
      expect(vxCalls).toBe(3);

      // Supported X + embed-fixer domains route cleanly; twitter.com is dropped
      expect(await fetchMediaFromUrl("https://x.com/elonmusk")).toEqual([]);
      expect(await fetchMediaFromUrl("https://fixupx.com/elonmusk")).toEqual([]);
      expect(await fetchMediaFromUrl("https://cunnyx.com/elonmusk")).toEqual([]);
      expect(await fetchMediaFromUrl("https://fixvx.com/elonmusk")).toEqual([]);
      expect(await fetchMediaFromUrl("https://twitter.com/u/status/101")).toEqual([]);
    } finally {
      fxServer.stop(true);
      vxServer.stop(true);
    }
  });
});

describe("TikTok Extractor (20s Timeout + 1x Rate-Limit Retry) & Unified Router", () => {
  test("extracts TikTok video & slides, retries on JSON & HTTP 429 rate limits, and routes all platforms via fetchMediaFromUrl", async () => {
    let rateLimitedCalls = 0;
    let http429Calls = 0;
    const tikServer = Bun.serve({
      port: 0,
      fetch(req) {
        const target = new URL(req.url).searchParams.get("url") ?? "";
        if (target.includes("vid1")) {
          return Response.json({
            code: 0,
            data: {
              play: "https://v16m.tiktokcdn.com/video1.mp4",
              duration: 21,
            },
          });
        }
        if (target.includes("nodur")) {
          return Response.json({
            code: 0,
            data: {
              play: "https://v16m.tiktokcdn.com/nodur.mp4",
              duration: 0,
            },
          });
        }
        if (target.includes("emptydata")) {
          return Response.json({ code: 0, data: {} });
        }
        if (target.includes("http429_ok")) {
          http429Calls++;
          if (http429Calls === 1) {
            return new Response("Too Many Requests", { status: 429 });
          }
          return Response.json({
            code: 0,
            data: {
              play: "https://v16m.tiktokcdn.com/after429.mp4",
              duration: 5,
            },
          });
        }
        if (target.includes("http429_always")) {
          return new Response("Too Many Requests", { status: 429 });
        }
        if (target.includes("ratelimit")) {
          rateLimitedCalls++;
          if (rateLimitedCalls === 1) {
            return Response.json({
              code: -1,
              msg: "Free Api Limit: 1 request / second.",
            });
          }
          return Response.json({
            code: 0,
            data: {
              play: "https://v16m.tiktokcdn.com/recovered.mp4",
              duration: 6,
            },
          });
        }
        if (target.includes("slides")) {
          return Response.json({
            code: 0,
            data: {
              images: [
                "https://p16.tiktokcdn.com/slide1.jpeg",
                "https://p16.tiktokcdn.com/slide2.jpeg",
              ],
              duration: 0,
            },
          });
        }
        return Response.json({ code: -1, msg: "Url parsing is failed!" });
      },
    });

    const routerMockServer = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/videos/ROUTERIG/1") {
          return new Response(null, {
            status: 302,
            headers: { Location: "https://scontent.cdninstagram.com/v/ig_router.mp4" },
          });
        }
        if (pathname === "/share/r/ROUTERFB/") {
          return new Response(
            '<html><head><meta property="og:video" content="https://video.fbcdn.net/v/fb_router.mp4"/></head></html>',
            { headers: { "Content-Type": "text/html" } }
          );
        }
        return new Response("not found", { status: 404 });
      },
    });

    const prevTik = process.env.TIKWM_API_URL;
    const prevIg = process.env.IG_PRIMARY_URL;
    const prevFb = process.env.FACEBED_URL;

    try {
      const tikApi = `http://127.0.0.1:${tikServer.port}/api/`;

      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/vid1/", tikApi, 5)
      ).toEqual([
        {
          url: "https://v16m.tiktokcdn.com/video1.mp4",
          duration: 21,
          isGif: false,
          isImage: false,
        },
      ]);

      // Zero duration omitted cleanly; empty data & network error return []
      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/nodur/", tikApi, 5)
      ).toEqual([
        {
          url: "https://v16m.tiktokcdn.com/nodur.mp4",
          isGif: false,
          isImage: false,
        },
      ]);
      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/emptydata/", tikApi, 5)
      ).toEqual([]);
      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/vid1/", "http://127.0.0.1:1/api/", 5)
      ).toEqual([]);

      // HTTP 429 retries once and succeeds; double HTTP 429 returns []
      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/http429_ok/", tikApi, 5)
      ).toEqual([
        {
          url: "https://v16m.tiktokcdn.com/after429.mp4",
          duration: 5,
          isGif: false,
          isImage: false,
        },
      ]);
      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/http429_always/", tikApi, 5)
      ).toEqual([]);

      // JSON rate-limited on 1st attempt -> auto-retries once and succeeds!
      expect(
        await fetchTikTokMedia("https://www.tiktok.com/@u/video/ratelimit", tikApi, 5)
      ).toEqual([
        {
          url: "https://v16m.tiktokcdn.com/recovered.mp4",
          duration: 6,
          isGif: false,
          isImage: false,
        },
      ]);
      expect(rateLimitedCalls).toBe(2);

      expect(
        await fetchTikTokMedia("https://www.tiktok.com/@u/photo/slides", tikApi, 5)
      ).toEqual([
        {
          url: "https://p16.tiktokcdn.com/slide1.jpeg",
          isGif: false,
          isImage: true,
        },
        {
          url: "https://p16.tiktokcdn.com/slide2.jpeg",
          isGif: false,
          isImage: true,
        },
      ]);

      // Non-rate-limit error fails fast without retry
      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/fail/", tikApi, 5)
      ).toEqual([]);

      // Unified fetchMediaFromUrl router dispatches TikTok, Instagram, and Facebook hosts
      process.env.TIKWM_API_URL = tikApi;
      process.env.IG_PRIMARY_URL = `http://127.0.0.1:${routerMockServer.port}`;
      process.env.FACEBED_URL = `http://127.0.0.1:${routerMockServer.port}`;

      expect(await fetchMediaFromUrl("https://vt.tiktok.com/vid1/")).toHaveLength(1);
      expect(
        await fetchMediaFromUrl("https://www.instagram.com/reel/ROUTERIG/")
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/ig_router.mp4",
          isGif: false,
          isImage: false,
        },
      ]);
      expect(
        await fetchMediaFromUrl("https://www.facebook.com/share/r/ROUTERFB/")
      ).toEqual([
        {
          url: "https://video.fbcdn.net/v/fb_router.mp4",
          isGif: false,
          isImage: false,
        },
      ]);

      expect(
        await fetchMediaFromUrl("https://tenor.com/view/anime-goku-gif-8246706")
      ).toEqual([]);
      expect(
        await fetchMediaFromUrl("https://klipy.com/gifs/begone-witch")
      ).toEqual([]);
      expect(await fetchMediaFromUrl("not-a-valid-url")).toEqual([]);
    } finally {
      if (prevTik === undefined) delete process.env.TIKWM_API_URL;
      else process.env.TIKWM_API_URL = prevTik;
      if (prevIg === undefined) delete process.env.IG_PRIMARY_URL;
      else process.env.IG_PRIMARY_URL = prevIg;
      if (prevFb === undefined) delete process.env.FACEBED_URL;
      else process.env.FACEBED_URL = prevFb;
      tikServer.stop(true);
      routerMockServer.stop(true);
    }
  });
});

describe("Instagram Reels & Posts Extractor (Primary + Fallback + /share/)", () => {
  test("resolves CDN MP4 redirect, falls back on primary error or .jpg thumbnail redirect, handles direct video/mp4 stream & share links, and rejects login redirects", async () => {
    let primaryHits = 0;

    const primaryServer = Bun.serve({
      port: 0,
      fetch(req) {
        primaryHits++;
        const { pathname } = new URL(req.url);
        if (pathname === "/videos/OKCODE1/1") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://scontent.cdninstagram.com/v/t2/reel1.mp4",
            },
          });
        }
        if (pathname === "/videos/JPGTHUMB/1") {
          // InstaFix failed to extract video and redirected /videos/{code}/1 to a .jpg thumbnail!
          return new Response(null, {
            status: 302,
            headers: {
              Location:
                "https://scontent.cdninstagram.com/v/t51.82787-15/thumb_n.jpg?stp=dst-jpg_e15_tt6",
            },
          });
        }
        if (pathname === "/videos/LOGINWALL/1") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://www.instagram.com/accounts/login/",
            },
          });
        }
        return new Response("error", { status: 500 });
      },
    });

    const fallbackServer = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/videos/FALLBACK2/1") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://scontent.cdninstagram.com/v/t2/reel2.mp4",
            },
          });
        }
        if (pathname === "/videos/JPGTHUMB/1") {
          return new Response(null, {
            status: 302,
            headers: {
              Location:
                "https://scontent.cdninstagram.com/v/t51.82787-15/thumb_n.jpg?stp=dst-jpg_e15_tt6",
            },
          });
        }
        if (pathname === "/reel/DIRECT3" || pathname === "/reel/JPGTHUMB") {
          return new Response(new Uint8Array([0]), {
            status: 206,
            headers: { "Content-Type": "video/mp4" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const shareServer = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/share/reel/SHAREXYZ/") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://www.instagram.com/reel/OKCODE1/?igsh=1",
            },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const igEndpoints = {
        primaryBaseUrl: `http://127.0.0.1:${primaryServer.port}`,
        fallbackBaseUrl: `http://127.0.0.1:${fallbackServer.port}`,
        directReelBaseUrl: `http://127.0.0.1:${fallbackServer.port}`,
      };

      // 1) Primary 302 -> scontent.cdninstagram.com MP4
      expect(
        await fetchInstagramReelMedia(
          "https://www.instagram.com/reel/OKCODE1/?igsh=abc",
          igEndpoints
        )
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/t2/reel1.mp4",
          isGif: false,
          isImage: false,
        },
      ]);
      expect(primaryHits).toBe(1);

      // 2) Primary 500 -> Fallback 302 succeeds (/username/reel/{code} format)
      expect(
        await fetchInstagramReelMedia(
          "https://www.instagram.com/nasa/reels/FALLBACK2/",
          igEndpoints
        )
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/t2/reel2.mp4",
          isGif: false,
          isImage: false,
        },
      ]);

      // 3) Direct 206 video/mp4 fallback succeeds
      expect(
        await fetchInstagramReelMedia(
          "https://instagram.com/reel/DIRECT3",
          igEndpoints
        )
      ).toEqual([
        {
          url: `http://127.0.0.1:${fallbackServer.port}/reel/DIRECT3`,
          isGif: false,
          isImage: false,
        },
      ]);

      // 4) Primary & Fallback redirect /videos/{code}/1 to .jpg thumbnail -> skips .jpg and falls through to direct /reel/{code} video/mp4!
      expect(
        await fetchInstagramReelMedia(
          "https://www.instagram.com/reel/JPGTHUMB/?utm_source=ig_web_copy_link",
          igEndpoints
        )
      ).toEqual([
        {
          url: `http://127.0.0.1:${fallbackServer.port}/reel/JPGTHUMB`,
          isGif: false,
          isImage: false,
        },
      ]);

      // 5) /share/reel/ resolves redirect -> shortcode -> CDN MP4
      expect(
        await fetchInstagramReelMedia(
          `http://127.0.0.1:${shareServer.port}/share/reel/SHAREXYZ/`,
          igEndpoints
        )
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/t2/reel1.mp4",
          isGif: false,
          isImage: false,
        },
      ]);

      // 6) Login redirect / private / non-reel returns []
      expect(
        await fetchInstagramReelMedia(
          "https://www.instagram.com/reel/LOGINWALL/",
          igEndpoints
        )
      ).toEqual([]);
      expect(
        await fetchInstagramReelMedia("https://www.instagram.com/nasa/", igEndpoints)
      ).toEqual([]);
    } finally {
      primaryServer.stop(true);
      fallbackServer.stop(true);
      shareServer.stop(true);
    }
  });

  test("extracts Instagram /p/ image posts, multi-slide carousels, ?img_index=N, /share/p/ links, and /p/ video posts", async () => {
    const postServer = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/p/SINGLEIMG") {
          return new Response(
            `<html><head>
              <meta name="twitter:image" content="/images/SINGLEIMG/1"/>
              <meta property="og:image" content="/images/SINGLEIMG/1"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        if (pathname === "/images/SINGLEIMG/1") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://scontent.cdninstagram.com/v/t51/photo1.jpg",
            },
          });
        }
        if (pathname === "/p/CAROUSEL3") {
          return new Response(
            `<html><head>
              <meta property="og:image" content="/images/CAROUSEL3/1"/>
              <meta property="og:image" content="/images/CAROUSEL3/2"/>
              <meta property="og:video" content="/videos/CAROUSEL3/3"/>
              <meta property="og:image" content="/images/CAROUSEL3/3"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        if (pathname === "/images/CAROUSEL3/1") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://scontent.cdninstagram.com/v/t51/slide1.jpg",
            },
          });
        }
        if (pathname === "/images/CAROUSEL3/2") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://scontent.cdninstagram.com/v/t51/slide2.webp",
            },
          });
        }
        if (pathname === "/videos/CAROUSEL3/3") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://scontent.cdninstagram.com/v/t2/slide3.mp4",
            },
          });
        }
        if (pathname === "/p/BROKENVIDP") {
          return new Response(
            `<html><head>
              <meta property="og:video" content="/videos/BROKENVIDP/1"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        if (pathname === "/videos/BROKENVIDP/1") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://scontent.cdninstagram.com/v/t51/broken_thumb.jpg",
            },
          });
        }
        if (pathname === "/reel/BROKENVIDP") {
          return new Response(new Uint8Array([0]), {
            status: 200,
            headers: { "Content-Type": "video/mp4" },
          });
        }
        if (pathname === "/share/p/SHAREP1/") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: "https://www.instagram.com/p/SINGLEIMG/?utm_source=ig_web",
            },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const base = `http://127.0.0.1:${postServer.port}`;
      const igEndpoints = {
        primaryBaseUrl: base,
        fallbackBaseUrl: base,
        directReelBaseUrl: base,
      };

      // 1) Single image /p/ post -> deduplicated isImage: true
      expect(
        await fetchInstagramMedia(
          "https://www.instagram.com/p/SINGLEIMG/",
          igEndpoints
        )
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/t51/photo1.jpg",
          isGif: false,
          isImage: true,
        },
      ]);

      // 2) Carousel with 2 photos + 1 video (poster og:image for slide 3 skipped!)
      expect(
        await fetchInstagramMedia(
          "https://www.instagram.com/natgeo/p/CAROUSEL3/",
          igEndpoints
        )
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/t51/slide1.jpg",
          isGif: false,
          isImage: true,
        },
        {
          url: "https://scontent.cdninstagram.com/v/t51/slide2.webp",
          isGif: false,
          isImage: true,
        },
        {
          url: "https://scontent.cdninstagram.com/v/t2/slide3.mp4",
          isGif: false,
          isImage: false,
        },
      ]);

      // 3) ?img_index=2 picks only slide 2
      expect(
        await fetchInstagramMedia(
          "https://www.instagram.com/p/CAROUSEL3/?img_index=2",
          igEndpoints
        )
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/t51/slide2.webp",
          isGif: false,
          isImage: true,
        },
      ]);

      // 4) /share/p/ redirect -> /p/SINGLEIMG -> CDN image
      expect(
        await fetchInstagramMedia(`${base}/share/p/SHAREP1/`, igEndpoints)
      ).toEqual([
        {
          url: "https://scontent.cdninstagram.com/v/t51/photo1.jpg",
          isGif: false,
          isImage: true,
        },
      ]);

      // 5) /p/ Reel whose OGP video redirects to .jpg falls back to directReelBaseUrl /reel/{code}
      expect(
        await fetchInstagramMedia(
          "https://www.instagram.com/p/BROKENVIDP/",
          igEndpoints
        )
      ).toEqual([
        {
          url: `${base}/reel/BROKENVIDP`,
          isGif: false,
          isImage: false,
        },
      ]);
    } finally {
      postServer.stop(true);
    }
  });

  test("enumerates every /p/ carousel slide via /videos/{code}/{n} (mixed photo + video, up to 20, stops at missing or repeated slide)", async () => {
    const cdn = "https://scontent.cdninstagram.com/v";
    const slideServer = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        const redirect = (loc: string) =>
          new Response(null, { status: 302, headers: { Location: loc } });
        // OGP mislabels the photo carousel as a single video (real uuinstagram behavior)
        if (/^\/p\/[A-Z0-9]+$/.test(pathname)) {
          return new Response(
            `<meta property="og:video" content="/videos/X/1"/>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        let m = pathname.match(/^\/videos\/MIXED7\/(\d+)$/);
        if (m) {
          const n = Number(m[1]);
          if (n > 7) return new Response("", { status: 200 });
          return redirect(n === 3 ? `${cdn}/t2/s3.mp4` : `${cdn}/t51/s${n}.webp?x=1`);
        }
        m = pathname.match(/^\/videos\/BIG25\/(\d+)$/);
        if (m) return redirect(`${cdn}/t51/big${m[1]}.jpg`);
        if (pathname.startsWith("/videos/REPEAT/")) return redirect(`${cdn}/t51/same.jpg`);
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const base = `http://127.0.0.1:${slideServer.port}`;
      const igEndpoints = { primaryBaseUrl: base, fallbackBaseUrl: base, directReelBaseUrl: base };

      // 1) 7-slide mixed carousel -> 6 photos + 1 video, stops at slide 8
      const mixed = await fetchInstagramMedia("https://www.instagram.com/p/MIXED7", igEndpoints);
      expect(mixed).toHaveLength(7);
      expect(mixed[0]).toEqual({ url: `${cdn}/t51/s1.webp?x=1`, isGif: false, isImage: true });
      expect(mixed[2]).toEqual({ url: `${cdn}/t2/s3.mp4`, isGif: false, isImage: false });
      expect(mixed.filter((s) => s.isImage)).toHaveLength(6);

      // 2) ?img_index=3 picks only that slide
      expect(
        await fetchInstagramMedia("https://www.instagram.com/p/MIXED7/?img_index=3", igEndpoints)
      ).toEqual([{ url: `${cdn}/t2/s3.mp4`, isGif: false, isImage: false }]);

      // 3) Capped at Instagram's 20-slide maximum
      const big = await fetchInstagramMedia("https://www.instagram.com/p/BIG25", igEndpoints);
      expect(big).toHaveLength(20);
      expect(big[19]!.url).toBe(`${cdn}/t51/big20.jpg`);

      // 4) Proxy repeating slide 1 for every index -> single photo, no duplicates
      expect(
        await fetchInstagramMedia("https://www.instagram.com/p/REPEAT", igEndpoints)
      ).toEqual([{ url: `${cdn}/t51/same.jpg`, isGif: false, isImage: true }]);
    } finally {
      slideServer.stop(true);
    }
  });
});

describe("Facebook Reels, Videos & Share Posts Extractor (Facebed OGP + fb.watch)", () => {
  test("extracts Facebook /share/r/ Reels (decoding &amp; entities), /share/p/ photos, fb.watch shortlinks, and skips login walls", async () => {
    const fbServer = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname, search } = new URL(req.url);
        if (pathname === "/share/r/1JiMudVVyX/") {
          return new Response(
            `<html><head>
              <meta property="og:video" content="https://video.fbcdn.net/v/t2/reel.mp4?efg=1&amp;oe=69D5"/>
              <meta property="og:video:secure_url" content="https://video.fbcdn.net/v/t2/reel.mp4?efg=1&amp;oe=69D5"/>
              <meta property="og:image" content="https://scontent.fbcdn.net/v/poster.jpg"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        if (pathname === "/reel/2219749265621764" && search.includes("from=short")) {
          return new Response(
            `<html><head>
              <meta property="og:video" content="https://video.fbcdn.net/v/t2/short_reel.mp4"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        if (pathname === "/share/p/FBPHOTO1/") {
          return new Response(
            `<html><head>
              <meta property="og:image" content="https://scontent.fbcdn.net/v/photo1.jpg?a=1&amp;b=2"/>
              <meta property="og:image" content="https://scontent.fbcdn.net/v/photo2.jpg"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        if (pathname === "/share/r/PRIVATE1/") {
          return new Response(
            `<html><head>
              <meta property="og:title" content="Log in or sign up to view"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        return new Response("not found", { status: 404 });
      },
    });

    const shortServer = Bun.serve({
      port: 0,
      fetch() {
        return new Response(null, {
          status: 302,
          headers: {
            Location: "https://www.facebook.com/reel/2219749265621764?from=short",
          },
        });
      },
    });

    try {
      const facebedBase = `http://127.0.0.1:${fbServer.port}`;

      // 1) /share/r/ decodes &amp; in fbcdn URL and drops unindexed video poster og:image
      expect(
        await fetchFacebookMedia(
          "https://www.facebook.com/share/r/1JiMudVVyX/",
          facebedBase
        )
      ).toEqual([
        {
          url: "https://video.fbcdn.net/v/t2/reel.mp4?efg=1&oe=69D5",
          isGif: false,
          isImage: false,
        },
      ]);

      // 2) /share/p/ multi-photo post keeps all photos and decodes &amp;
      expect(
        await fetchFacebookMedia(
          "https://www.facebook.com/share/p/FBPHOTO1/",
          facebedBase
        )
      ).toEqual([
        {
          url: "https://scontent.fbcdn.net/v/photo1.jpg?a=1&b=2",
          isGif: false,
          isImage: true,
        },
        {
          url: "https://scontent.fbcdn.net/v/photo2.jpg",
          isGif: false,
          isImage: true,
        },
      ]);

      // 3) Shortlink redirect (like fb.watch) resolves to facebook.com path -> facebed
      expect(
        await fetchFacebookMedia(
          `http://127.0.0.1:${shortServer.port}/abcXYZ/`,
          facebedBase,
          true
        )
      ).toEqual([
        {
          url: "https://video.fbcdn.net/v/t2/short_reel.mp4",
          isGif: false,
          isImage: false,
        },
      ]);

      // 4) Private / login-walled post, 404 upstream, and invalid URL return []
      expect(
        await fetchFacebookMedia(
          "https://www.facebook.com/share/r/PRIVATE1/",
          facebedBase
        )
      ).toEqual([]);
      expect(
        await fetchFacebookMedia(
          "https://www.facebook.com/share/r/MISSING404/",
          facebedBase
        )
      ).toEqual([]);
      expect(await fetchFacebookMedia("not-a-valid-url", facebedBase)).toEqual([]);
    } finally {
      fbServer.stop(true);
      shortServer.stop(true);
    }
  });
});
