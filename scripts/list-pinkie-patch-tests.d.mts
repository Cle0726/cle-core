export function listPinkiePatchTests(
  patches: Array<{ name: string; test?: string | string[] }>,
  exists: (file: string) => boolean,
): string[];
