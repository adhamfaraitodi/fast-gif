import { createDiscordClient, registerGracefulShutdown } from "./src/bot";

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("Missing DISCORD_TOKEN environment variable.");
  process.exit(1);
}

// Optional HTTP health server when PORT is set by PaaS environments
const healthServer = process.env.PORT
  ? Bun.serve({
      port: Number(process.env.PORT),
      fetch: () => new Response("OK"),
    })
  : null;

const client = createDiscordClient();
registerGracefulShutdown(client, healthServer);
await client.login(token);
