import { Client, Events, GatewayIntentBits } from "discord.js";
import {
  cleanupFile,
  convertToGif,
  extractTwitterUrls,
  fetchCobaltMp4Url,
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
  fetchCobaltMp4Url?: typeof fetchCobaltMp4Url;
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

  const resolveMp4 = deps.fetchCobaltMp4Url ?? fetchCobaltMp4Url;
  const probeDuration = deps.getVideoDuration ?? getVideoDuration;
  const makeGif = deps.convertToGif ?? convertToGif;

  for (const url of urls) {
    let gifPath: string | null = null;
    try {
      const mp4Url = await resolveMp4(url);
      if (!mp4Url) continue;

      const duration = await probeDuration(mp4Url);
      if (!isValidDuration(duration)) continue;

      gifPath = await makeGif(mp4Url);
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
