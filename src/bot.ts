import { Client, Events, GatewayIntentBits, Options } from "discord.js";
import {
  type EmbedLike,
  type GifMaxWidth,
  MAX_FILES_PER_REPLY,
  MAX_GIF_BYTES,
  MAX_GIF_WIDTH,
  MAX_INPUT_DURATION_SECONDS,
  MAX_UPLOAD_DURATION_SECONDS,
  MAX_VIDEO_GIF_BYTES,
  type TwitterMedia,
  type UploadedAttachment,
  type UploadedSticker,
  cleanupFile,
  convertImageToGif,
  convertToGif,
  downloadDirectGif,
  extractBotGifMedia,
  extractEmbeddedMedia,
  extractStickerMedia,
  extractSupportedUrls,
  extractTwitterStatusId,
  extractUploadedMedia,
  fetchMediaFromUrl,
  type fetchTwitterMedia,
  getVideoDuration,
  isValidDuration,
  parseGifCommand,
  resizeGif,
} from "./pipeline";

export type ReplyFile = string | { attachment: string; name: string };

export interface ValueCollection<T> {
  values(): Iterable<T>;
}

export type AttachmentCollection = ValueCollection<UploadedAttachment>;

export interface MentionedRole {
  tags?: { botId?: string } | null;
}

export interface MessageMediaSource {
  content?: string | null;
  attachments?: AttachmentCollection | null;
  stickers?: ValueCollection<UploadedSticker> | null;
  embeds?: Iterable<EmbedLike> | null;
  messageSnapshots?: ValueCollection<MessageMediaSource> | null;
}

export interface ReferencedMessage extends MessageMediaSource {
  author?: { id?: string } | null;
}

export interface IncomingMessage extends MessageMediaSource {
  author: { bot: boolean };
  content: string;
  client?: { user?: { id: string } | null };
  mentions?: { roles?: ValueCollection<MentionedRole> | null } | null;
  reference?: { messageId?: string } | null;
  fetchReference?: () => Promise<ReferencedMessage>;
  reply: (options: {
    files: ReplyFile[];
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
  resizeGif?: typeof resizeGif;
}

// Check raw <@id> / <@!id> or managed bot role <@&roleId> in text so replying never triggers by accident
export function isBotMentioned(
  content: string,
  botId: string | null | undefined,
  roles?: Iterable<MentionedRole> | null
): boolean {
  if (!botId) return false;
  if (content.includes(`<@${botId}>`) || content.includes(`<@!${botId}>`)) {
    return true;
  }
  if (roles && content.includes("<@&")) {
    for (const role of roles) {
      if (role.tags?.botId === botId) return true;
    }
  }
  return false;
}

function extractUserMessageMedia(
  msg: MessageMediaSource,
  allowEmbedded = true
): TwitterMedia[] {
  const fromAttachments = extractUploadedMedia(msg.attachments?.values() ?? []);
  if (fromAttachments.length > 0) return fromAttachments;

  const fromStickers = extractStickerMedia(msg.stickers?.values() ?? []);
  if (fromStickers.length > 0) return fromStickers;

  if (allowEmbedded) {
    const fromEmbeds = extractEmbeddedMedia(msg.embeds ?? [], msg.content ?? "");
    if (fromEmbeds.length > 0) return fromEmbeds;
  }

  if (msg.messageSnapshots) {
    for (const snapshot of msg.messageSnapshots.values()) {
      const fromSnapshot = extractUserMessageMedia(snapshot, true);
      if (fromSnapshot.length > 0) return fromSnapshot;
    }
  }

  return [];
}

export function formatReplyFiles(
  batch: string[],
  gifName: string | null,
  totalFiles: number,
  startIndex = 0
): ReplyFile[] {
  if (!gifName || batch.length === 0) return batch;
  if (totalFiles === 1) {
    return [{ attachment: batch[0]!, name: `${gifName}.gif` }];
  }
  return batch.map((attachment, idx) => ({
    attachment,
    name: `${gifName}-${startIndex + idx + 1}.gif`,
  }));
}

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

async function acceptOutputWithinLimit(
  path: string,
  maxBytes: number,
  createdFiles: string[]
): Promise<string | null> {
  createdFiles.push(path);
  const size = Bun.file(path).size;
  if (size <= 0 || size > maxBytes) {
    await cleanupFile(path);
    return null;
  }
  return path;
}

async function processAndReplyMedia(
  mediaList: TwitterMedia[],
  maxDurationSeconds: number,
  message: IncomingMessage,
  deps: PipelineDeps,
  sourceLabel: string,
  gifName: string | null = null,
  maxWidth: GifMaxWidth = MAX_GIF_WIDTH,
  hasExplicitSize = false,
  square = false
): Promise<void> {
  const fetchDirectGif = deps.downloadDirectGif ?? downloadDirectGif;
  const probeDuration = deps.getVideoDuration ?? getVideoDuration;
  const makeGif = deps.convertToGif ?? convertToGif;
  const makeImageGif = deps.convertImageToGif ?? convertImageToGif;
  const makeResizedGif = deps.resizeGif ?? resizeGif;

  const createdFiles: string[] = [];
  try {
    const results = await Promise.all(
      mediaList.map(async (media): Promise<string | null> => {
        try {
          const isDirectGifSource =
            media.url === media.gifUrl || /\.gif(?:$|[?#])/i.test(media.url);
          const bypassDirectGif =
            square || (hasExplicitSize && maxWidth !== null && !isDirectGifSource);

          // Direct GIF pass-through (X GIFs, bot GIFs & <=160px Discord Favorite GIFs <= 10 MB)
          if (media.isGif && media.gifUrl && !bypassDirectGif) {
            const direct = await fetchDirectGif(media.gifUrl);
            if (direct.status === "ok") {
              createdFiles.push(direct.path);
              return direct.path;
            }
            if (direct.status === "too_large" || isDirectGifSource) {
              return null;
            }
          } else if (media.isGif && (!media.gifUrl || (square && isDirectGifSource))) {
            // User-uploaded / Sticker / >160px GIFs & WebPs / gif.fxtwitter MP4 rewrite / -square on .gif
            const path = await makeResizedGif(media.url, undefined, maxWidth, square);
            return acceptOutputWithinLimit(path, MAX_GIF_BYTES, createdFiles);
          }

          if (media.isImage) {
            const path = await makeImageGif(media.url, undefined, maxWidth, square);
            return acceptOutputWithinLimit(path, MAX_GIF_BYTES, createdFiles);
          }

          const duration =
            media.duration !== undefined && media.duration > 0
              ? media.duration
              : await probeDuration(media.url);
          if (!isValidDuration(duration, maxDurationSeconds)) return null;

          // <1s clips (e.g. 2-frame 20fps X GIFs) would collapse to 1 frame at 10 FPS; keep native frames
          const path = await (duration < 1 ? makeResizedGif : makeGif)(
            media.url,
            undefined,
            maxWidth,
            square
          );
          const maxOutputBytes = media.isGif ? MAX_GIF_BYTES : MAX_VIDEO_GIF_BYTES;
          return acceptOutputWithinLimit(path, maxOutputBytes, createdFiles);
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
    if (gifPaths.length === 0) return;

    let sentCount = 0;
    for (const batch of batchFilesBySize(gifPaths)) {
      await message.reply({
        files: formatReplyFiles(batch, gifName, gifPaths.length, sentCount),
        allowedMentions: { repliedUser: false },
      });
      sentCount += batch.length;
    }
  } catch (error) {
    console.error(`[fast-gif] Failed processing ${sourceLabel}:`, error);
  } finally {
    if (createdFiles.length > 0) {
      await Promise.all(createdFiles.map(cleanupFile));
    }
  }
}

export async function processMessage(
  message: IncomingMessage,
  deps: PipelineDeps = {}
): Promise<void> {
  if (message.author.bot) return;

  const botId = message.client?.user?.id;
  const mentioned = isBotMentioned(
    message.content,
    botId,
    message.content.includes("<@&") ? message.mentions?.roles?.values() : null
  );
  const command = mentioned ? parseGifCommand(message.content) : null;
  const customGifName = command?.name ?? null;
  const gifMaxWidth: GifMaxWidth = command ? command.maxWidth : MAX_GIF_WIDTH;
  const hasExplicitSize = command?.hasExplicitSize ?? false;
  const gifSquare = command?.square ?? false;
  let urls = extractSupportedUrls(message.content);

  if (mentioned) {
    let uploadedMedia = extractUserMessageMedia(message, urls.length === 0);
    let sourceLabel = "user upload";

    if (
      uploadedMedia.length === 0 &&
      message.reference?.messageId &&
      message.fetchReference
    ) {
      try {
        const refMsg = await message.fetchReference();
        if (botId && refMsg.author?.id === botId) {
          if (customGifName || gifSquare) {
            uploadedMedia = extractBotGifMedia(
              refMsg.attachments?.values() ?? []
            );
            sourceLabel = "bot gif rename";
          }
        } else {
          uploadedMedia = extractUserMessageMedia(refMsg, true);
          // Reply @bot [name] [-s|-m|-l|-full] [-square] to a message holding X/TikTok/IG/FB links -> run the link extractors
          if (uploadedMedia.length === 0 && urls.length === 0) {
            urls = extractSupportedUrls(refMsg.content ?? "");
          }
        }
      } catch {
        // Replied message deleted or inaccessible
      }
    }

    if (uploadedMedia.length > 0) {
      await processAndReplyMedia(
        uploadedMedia,
        MAX_UPLOAD_DURATION_SECONDS,
        message,
        deps,
        sourceLabel,
        customGifName,
        gifMaxWidth,
        hasExplicitSize,
        gifSquare
      );
    }
  }

  if (urls.length === 0) return;

  const resolveMedia =
    deps.fetchMediaFromUrl ?? deps.fetchTwitterMedia ?? fetchMediaFromUrl;

  const seenTweetIds = new Set<string>();
  for (const url of urls) {
    const tweetId = extractTwitterStatusId(url);
    if (tweetId) {
      if (seenTweetIds.has(tweetId)) continue;
      seenTweetIds.add(tweetId);
    }
    try {
      const mediaList = await resolveMedia(url);
      if (mediaList.length === 0) continue;
      await processAndReplyMedia(
        mediaList,
        MAX_INPUT_DURATION_SECONDS,
        message,
        deps,
        url,
        customGifName,
        gifMaxWidth,
        hasExplicitSize,
        gifSquare
      );
    } catch (error) {
      console.error(`[fast-gif] Failed processing ${url}:`, error);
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
    // Stateless Railway RAM guard: avoid retaining messages, users, or members in heap
    makeCache: Options.cacheWithLimits({
      MessageManager: 0,
      ReactionManager: 0,
      ReactionUserManager: 0,
      PresenceManager: 0,
      VoiceStateManager: 0,
      ThreadMemberManager: 0,
      StageInstanceManager: 0,
      GuildInviteManager: 0,
      GuildScheduledEventManager: 0,
      AutoModerationRuleManager: 0,
      BaseGuildEmojiManager: 0,
      GuildEmojiManager: 0,
      GuildStickerManager: 0,
      GuildBanManager: 0,
      UserManager: {
        maxSize: 0,
        keepOverLimit: (user) => user.id === user.client.user?.id,
      },
      GuildMemberManager: {
        maxSize: 0,
        keepOverLimit: (member) => member.id === member.client.user?.id,
      },
    }),
  });

  client.once(Events.ClientReady, () => {
    console.log("Ready!");
  });

  client.on(Events.MessageCreate, (message) => {
    void processMessage(message);
  });

  return client;
}

/**
 * Closes the Discord gateway immediately on `SIGTERM`/`SIGINT` so Railway rolling
 * deploys never run two active listeners at once (preventing duplicate GIF replies).
 */
export function registerGracefulShutdown(
  client: { destroy: () => unknown },
  server?: { stop: (closeActiveConnections?: boolean) => unknown } | null,
  exitFn: (code: number) => void = (code) => process.exit(code)
): (signal: string) => Promise<void> {
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.off("SIGTERM", onSigterm);
    process.off("SIGINT", onSigint);
    console.log(`[fast-gif] Received ${signal}, disconnecting Discord gateway...`);
    try {
      server?.stop(true);
      await client.destroy();
    } finally {
      exitFn(0);
    }
  };
  const onSigterm = () => void shutdown("SIGTERM");
  const onSigint = () => void shutdown("SIGINT");
  process.once("SIGTERM", onSigterm);
  process.once("SIGINT", onSigint);
  return shutdown;
}
