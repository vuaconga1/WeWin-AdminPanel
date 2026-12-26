import "server-only";
import { google, type drive_v3 } from "googleapis";
import { Readable } from "node:stream";

const FOLDER_ID =
  process.env.WEWORK_DRIVE_FOLDER_ID?.trim() ||
  process.env.TICKET_DRIVE_FOLDER_ID?.trim() ||
  "";
const DRIVE_TIMEOUT_MS = 8_000;

type ServiceAccountJson = { client_email: string; private_key: string };

function loadServiceAccount(): ServiceAccountJson | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ServiceAccountJson;
    if (!parsed.client_email || !parsed.private_key) return null;
    return {
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, "\n"),
    };
  } catch {
    return null;
  }
}

function oauthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_DRIVE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim() &&
      process.env.GOOGLE_DRIVE_REFRESH_TOKEN?.trim(),
  );
}

export function isWeworkDriveConfigured(): boolean {
  return Boolean(FOLDER_ID && (loadServiceAccount() || oauthConfigured()));
}

function driveClient(): drive_v3.Drive {
  if (oauthConfigured()) {
    const oauth2 = new google.auth.OAuth2(
      process.env.GOOGLE_DRIVE_CLIENT_ID!.trim(),
      process.env.GOOGLE_DRIVE_CLIENT_SECRET!.trim(),
    );
    oauth2.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN!.trim() });
    return google.drive({ version: "v3", auth: oauth2 });
  }
  const sa = loadServiceAccount();
  if (!sa) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not configured");
  const subject = process.env.GOOGLE_DRIVE_IMPERSONATE_USER?.trim() || undefined;
  const auth = new google.auth.JWT({
    email: sa.client_email,
    key: sa.private_key,
    scopes: ["https://www.googleapis.com/auth/drive"],
    subject,
  });
  return google.drive({ version: "v3", auth });
}

export async function uploadWeworkFile(opts: {
  taskId: string;
  fileName: string;
  mimeType: string;
  data: Buffer;
}): Promise<{ fileId: string }> {
  const drive = driveClient();
  const res = await drive.files.create(
    {
      requestBody: {
        name: opts.fileName,
        parents: [FOLDER_ID],
        appProperties: { wewinWeworkTaskId: opts.taskId },
      },
      media: { mimeType: opts.mimeType, body: Readable.from(opts.data) },
      fields: "id",
      supportsAllDrives: true,
    },
    { timeout: DRIVE_TIMEOUT_MS },
  );
  const fileId = res.data.id;
  if (!fileId) throw new Error("Drive upload returned no file id");
  return { fileId };
}

export async function downloadWeworkFile(fileId: string): Promise<{ data: Buffer; mimeType: string }> {
  const drive = driveClient();
  const meta = await drive.files.get(
    { fileId, fields: "mimeType", supportsAllDrives: true },
    { timeout: DRIVE_TIMEOUT_MS },
  );
  const res = await drive.files.get(
    { fileId, alt: "media", supportsAllDrives: true },
    { timeout: DRIVE_TIMEOUT_MS, responseType: "arraybuffer" },
  );
  return {
    data: Buffer.from(res.data as ArrayBuffer),
    mimeType: meta.data.mimeType || "application/octet-stream",
  };
}
