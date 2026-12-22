/**
 * One-shot Official-API OA history pull into the current DATABASE_URL.
 * Usage: node --conditions=react-server --import tsx scripts/sync-zalo-oa-history.ts
 */
import { prisma } from "../src/lib/db";
import { runOaHistorySyncNow } from "../src/lib/zalo/history-sync";

async function main() {
  const status = await runOaHistorySyncNow("cli");
  const conversations = await prisma.zaloConversation.count();
  const messages = await prisma.zaloMessage.count();
  console.log(JSON.stringify({ ...status, conversations, messages }));
  await prisma.$disconnect();
  if (status.lastError) process.exitCode = 1;
}

void main();
