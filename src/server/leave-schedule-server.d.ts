export function isSensitiveLeaveHeader(header: string): boolean;
export function stripSensitiveLeaveColumns(
  headers: string[],
  rows: string[][],
): { headers: string[]; rows: string[][] };
export function receiveLeaveSchedule(
  request: Request,
  db?: {
    query: (
      sql: string,
      params?: unknown[],
    ) => Promise<{ rowCount: number | null; rows: Record<string, unknown>[] }>;
  },
): Promise<Response>;
export function createLeaveScheduleHandler(
  isAllowed: (request: Request) => boolean | Promise<boolean>,
  db?: unknown,
): (request: Request) => Promise<Response>;
