export function createWorkingScheduleHandler(
  isAdmin: (request: Request) => boolean | Promise<boolean>,
): (request: Request) => Promise<Response>;

export function receiveWorkingSchedule(request: Request): Promise<Response>;
