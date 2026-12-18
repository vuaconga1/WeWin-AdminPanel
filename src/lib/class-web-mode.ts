export type ClassWebMode = "READ_ONLY" | "WRITE" | "SEND";

const levels: Record<ClassWebMode, number> = { READ_ONLY: 0, WRITE: 1, SEND: 2 };

/** Missing or invalid configuration fails closed, independently of the Connector. */
export function classWebAllowsMode(mode: ClassWebMode): boolean {
  const configured = process.env.CLASS_WEB_MAX_MODE;
  const ceiling = configured === "SEND" ? 2 : configured === "WRITE" ? 1 : 0;
  return levels[mode] <= ceiling;
}

export function effectiveClassWebMode(mode: string): ClassWebMode {
  return (mode === "WRITE" || mode === "SEND") && classWebAllowsMode(mode)
    ? mode : "READ_ONLY";
}
