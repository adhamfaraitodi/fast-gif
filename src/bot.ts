import { Client, Events, GatewayIntentBits } from "discord.js";
import {
  MAX_GIF_BYTES,
  cleanupFile,
  convertImageToGif,
  convertToGif,
  downloadDirectGif,
  extractSupportedUrls,
  fetchMediaFromUrl,
  type fetchTwitterMedia,
  getVideoDuration,
  isValidDuration,
} from "./pipeline";

export interface IncomingMessage {
  author: { bot: boolean };
  content: string;
  reply: (options: {
    files: string[];
    allowedMentions?: { repliedUser: boolean };
  }) => Promise<unknown>;
}

export interface PipelineDeps {
  fetchMediaFromUrl?: typeof fetchMediaFromUrl;
  fetchTwitterMedia?: typeof fetchTwitterMedia;
  downloadDirectGif?: typeof downloadDirectGif;
  getVideoDuration?: typeof getVideoDuration;
  convertToGif?: typeof convertToGif;
  convertImageToGif?: typeof convertImageToGif;
}

const MAX_FILES_PER_REPLY = 10;

function batchFilesBySize(
  paths: string[],
  maxBytes = MAX_GIF_BYTES
): string[][] {
  const batches: string[][] = [];
  let currentBatch: string[] = [];
  let currentBytes = 0;

  for (const path of paths) {
    const fileBytes = Bun.file(path).size;
    if (
      currentBatch.length > 0 &&
      (currentBatch.length >= MAX_FILES_PER_REPLY ||
        currentBytes + fileBytes > maxBytes)
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      currentBytes = 0;
    }
    currentBatch.push(path);
    currentBytes += fileBytes;
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }
  return batches;
}

export async function processMessage(
  message: IncomingMessage,
  deps: PipelineDeps = {}
): Promise<void> {
  if (message.author.bot) return;

  const urls = extractSupportedUrls(message.content);
  if (urls.length === 0) return;

  const resolveMedia =
    deps.fetchMediaFromUrl ?? deps.fetchTwitterMedia ?? fetchMediaFromUrl;
  const fetchDirectGif = deps.downloadDirectGif ?? downloadDirectGif;
  const probeDuration = deps.getVideoDuration ?? getVideoDuration;
  const makeGif = deps.convertToGif ?? convertToGif;
  const makeImageGif = deps.convertImageToGif ?? convertImageToGif;

  for (const url of urls) {
    const createdFiles: string[] = [];
    try {
      const mediaList = await resolveMedia(url);
      if (mediaList.length === 0) continue;

      const results = await Promise.all(
        mediaList.map(async (media): Promise<string | null> => {
          try {
            // Direct GIFs (Twitter/Tenor/Klipy): download with size check only (no ffprobe/ffmpeg)
            if (media.isGif && media.gifUrl) {
              const direct = await fetchDirectGif(media.gifUrl);
              if (direct.status === "ok") {
                createdFiles.push(direct.path);
                return direct.path;
              }
              if (
                direct.status === "too_large" ||
                media.url === media.gifUrl ||
                /\.gif(?:$|[?#])/i.test(media.url)
              ) {
                return null;
              }
            }

            // Static photos/images -> compact 1-frame 160px GIF (free Discord Favorite/sticker)
            if (media.isImage) {
              const path = await makeImageGif(media.url);
              createdFiles.push(path);
              return path;
            }

            const duration =
              media.duration !== undefined && media.duration > 0
                ? media.duration
                : await probeDuration(media.url);
            if (!isValidDuration(duration)) return null;

            const path = await makeGif(media.url);
            createdFiles.push(path);
            return path;
          } catch (error) {
            console.error(
              `[fast-gif] Failed processing asset ${media.url}:`,
              error
            );
            return null;
          }
        })
      );

      const gifPaths = results.filter((p): p is string => p !== null);
      if (gifPaths.length === 0) continue;

      for (const batch of batchFilesBySize(gifPaths)) {
        await message.reply({
          files: batch,
          allowedMentions: { repliedUser: false },
        });
      }
    } catch (error) {
      console.error(`[fast-gif] Failed processing ${url}:`, error);
    } finally {
      if (createdFiles.length > 0) {
        await Promise.all(createdFiles.map(cleanupFile));
      }
    }
  }
}

export function createDiscordClient(): Client {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  client.once(Events.ClientReady, () => {
    console.log("Ready!");
  });

  client.on(Events.MessageCreate, (message) => {
    void processMessage(message);
  });

  return client;
}
