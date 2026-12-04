import { createDiscordClient } from "./src/bot";

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("Missing DISCORD_TOKEN environment variable.");
  process.exit(1);
}

// Render Free "Web Service" requires an open HTTP port to pass health scans
if (process.env.PORT) {
  Bun.serve({
    port: Number(process.env.PORT),
    fetch: () => new Response("OK"),
  });
}

const client = createDiscordClient();
await client.login(token);
