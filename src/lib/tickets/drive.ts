import "server-only";
import { google, type drive_v3 } from "googleapis";
import { Readable } from "node:stream";

const FOLDER_ID =
  process.env.TICKET_DRIVE_FOLDER_ID?.trim() ||
  "1Ddb3I0U2Lqmiyq-q5JaGypSkxdmtzXXB";

/** Per-request gaxios timeout — do not let a hung Drive call hold the function. */
const DRIVE_TIMEOUT_MS = 8_000;
const CRON_DELETE_CONCURRENCY = 5;
const CRON_DEADLINE_MS = 50_000;

type ServiceAccountJson = {
  client_email: string;
  private_key: string;
};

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

export function isTicketDriveConfigured(): boolean {
  return Boolean(FOLDER_ID && (loadServiceAccount() || oauthConfigured()));
}

export function ticketDriveFolderId(): string {
  return FOLDER_ID;
}

export function isDriveStorageQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /storage quota|Service Accounts do not have storage quota/i.test(msg);
}

function driveClient(): drive_v3.Drive {
  if (oauthConfigured()) {
    const oauth2 = new google.auth.OAuth2(
      process.env.GOOGLE_DRIVE_CLIENT_ID!.trim(),
      process.env.GOOGLE_DRIVE_CLIENT_SECRET!.trim(),
    );
    oauth2.setCredentials({
      refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN!.trim(),
    });
    return google.drive({ version: "v3", auth: oauth2 });
  }

  const sa = loadServiceAccount();
  if (!sa) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not configured");
  }

  // Workspace only: impersonate a real user so uploads use that user's Drive quota.
  // Requires domain-wide delegation for the service account.
  const subject = process.env.GOOGLE_DRIVE_IMPERSONATE_USER?.trim() || undefined;
  const auth = new google.auth.JWT({
    email: sa.client_email,
    key: sa.private_key,
    scopes: ["https://www.googleapis.com/auth/drive"],
    subject,
  });
  return google.drive({ version: "v3", auth });
}

function extForMime(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "image/gif") return "gif";
  return "bin";
}

/** Upload one ticket screenshot into the shared Drive folder. */
export async function uploadTicketPhoto(opts: {
  ticketCode: string;
  position: number;
  mimeType: string;
  data: Buffer;
}): Promise<{ fileId: string }> {
  const drive = driveClient();
  const name = `${opts.ticketCode}-${String(opts.position + 1).padStart(2, "0")}.${extForMime(opts.mimeType)}`;
  const res = await drive.files.create(
    {
      requestBody: {
        name,
        parents: [FOLDER_ID],
        appProperties: {
          wewinTicketCode: opts.ticketCode,
          wewinPosition: String(opts.position),
        },
      },
      media: {
        mimeType: opts.mimeType,
        body: Readable.from(opts.data),
      },
      fields: "id",
      supportsAllDrives: true,
    },
    { timeout: DRIVE_TIMEOUT_MS },
  );
  const fileId = res.data.id;
  if (!fileId) throw new Error("Drive upload returned no file id");
  return { fileId };
}

/** Download a Drive file as bytes. */
export async function downloadTicketPhoto(
  fileId: string,
): Promise<{ data: Buffer; mimeType: string }> {
  const drive = driveClient();
  const meta = await drive.files.get(
    {
      fileId,
      fields: "mimeType",
      supportsAllDrives: true,
    },
    { timeout: DRIVE_TIMEOUT_MS },
  );
  const res = await drive.files.get(
    {
      fileId,
      alt: "media",
      supportsAllDrives: true,
    },
    { responseType: "arraybuffer", timeout: DRIVE_TIMEOUT_MS },
  );
  const data = Buffer.from(res.data as ArrayBuffer);
  return {
    data,
    mimeType: meta.data.mimeType || "application/octet-stream",
  };
}

/** Best-effort delete of one Drive file (rollback / cleanup). */
export async function deleteTicketPhoto(fileId: string): Promise<void> {
  if (!fileId || !isTicketDriveConfigured()) return;
  const drive = driveClient();
  await drive.files.delete(
    {
      fileId,
      supportsAllDrives: true,
    },
    { timeout: DRIVE_TIMEOUT_MS },
  );
}

/**
 * Delete files in the ticket folder whose Drive createdTime is before `before`.
 * Returns deleted Drive file ids.
 */
export async function deleteTicketPhotosCreatedBefore(
  before: Date,
): Promise<{ deletedIds: string[]; scanned: number }> {
  if (!isTicketDriveConfigured()) {
    return { deletedIds: [], scanned: 0 };
  }
  const drive = driveClient();
  const cutoff = before.toISOString();
  const deletedIds: string[] = [];
  let pageToken: string | undefined;
  let scanned = 0;
  const startedAt = Date.now();

  do {
    if (Date.now() - startedAt > CRON_DEADLINE_MS) break;

    const list = await drive.files.list(
      {
        q: `'${FOLDER_ID}' in parents and trashed = false and createdTime < '${cutoff}'`,
        fields: "nextPageToken, files(id, name, createdTime)",
        pageSize: 100,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        spaces: "drive",
      },
      { timeout: DRIVE_TIMEOUT_MS },
    );
    const files = list.data.files ?? [];
    scanned += files.length;

    for (let i = 0; i < files.length; i += CRON_DELETE_CONCURRENCY) {
      if (Date.now() - startedAt > CRON_DEADLINE_MS) break;
      const batch = files.slice(i, i + CRON_DELETE_CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map(async (file) => {
          if (!file.id) return null;
          await drive.files.delete(
            { fileId: file.id, supportsAllDrives: true },
            { timeout: DRIVE_TIMEOUT_MS },
          );
          return file.id;
        }),
      );
      for (const result of results) {
        if (result.status === "fulfilled" && result.value) {
          deletedIds.push(result.value);
        } else if (result.status === "rejected") {
          console.error("[ticket-drive] delete failed", result.reason);
        }
      }
    }
    pageToken = list.data.nextPageToken ?? undefined;
  } while (pageToken && Date.now() - startedAt <= CRON_DEADLINE_MS);

  return { deletedIds, scanned };
}
