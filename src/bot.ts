import { Client, Events, GatewayIntentBits } from "discord.js";
import {
  cleanupFile,
  convertToGif,
  downloadDirectGif,
  extractTwitterUrls,
  fetchTwitterMedia,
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
  fetchTwitterMedia?: typeof fetchTwitterMedia;
  downloadDirectGif?: typeof downloadDirectGif;
  getVideoDuration?: typeof getVideoDuration;
  convertToGif?: typeof convertToGif;
}

export async function processMessage(
  message: IncomingMessage,
  deps: PipelineDeps = {}
): Promise<void> {
  if (message.author.bot) return;

  const urls = extractTwitterUrls(message.content);
  if (urls.length === 0) return;

  const resolveMedia = deps.fetchTwitterMedia ?? fetchTwitterMedia;
  const fetchDirectGif = deps.downloadDirectGif ?? downloadDirectGif;
  const probeDuration = deps.getVideoDuration ?? getVideoDuration;
  const makeGif = deps.convertToGif ?? convertToGif;

  for (const url of urls) {
    let gifPath: string | null = null;
    try {
      const media = await resolveMedia(url);
      if (!media) continue;

      // Twitter GIFs: download GIF directly with size check only (no ffprobe/ffmpeg)
      if (media.isGif && media.gifUrl) {
        const direct = await fetchDirectGif(media.gifUrl);
        if (direct.status === "ok") {
          gifPath = direct.path;
        } else if (direct.status === "too_large") {
          continue;
        }
      }

      if (!gifPath) {
        const duration =
          media.duration !== undefined && media.duration > 0
            ? media.duration
            : await probeDuration(media.url);
        if (!isValidDuration(duration)) continue;

        gifPath = await makeGif(media.url);
      }

      await message.reply({
        files: [gifPath],
        allowedMentions: { repliedUser: false },
      });
    } catch (error) {
      console.error(`[fast-gif] Failed processing ${url}:`, error);
    } finally {
      if (gifPath) {
        await cleanupFile(gifPath);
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
