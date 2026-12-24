export function isSensitiveLeaveHeader(header: string): boolean;
export function stripSensitiveLeaveColumns(
  headers: string[],
  rows: string[][],
): { headers: string[]; rows: string[][] };
export function receiveLeaveSchedule(request: Request, db?: unknown): Promise<Response>;
export function createLeaveScheduleHandler(
  isAllowed: (request: Request) => boolean | Promise<boolean>,
  db?: unknown,
): (request: Request) => Promise<Response>;
