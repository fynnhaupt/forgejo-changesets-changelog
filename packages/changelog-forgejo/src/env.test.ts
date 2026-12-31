import fs from "node:fs/promises";
import { beforeEach, expect, test, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("FORGEJO_TOKEN", undefined);
});

test("reads variables from the .env file", async () => {
  vi.spyOn(fs, "readFile").mockResolvedValue("FORGEJO_TOKEN=from-file");
  const { readEnv } = await import("./env.ts");

  await expect(readEnv("FORGEJO_TOKEN")).resolves.toBe("from-file");
  await expect(readEnv("FORGEJO_REPOSITORY")).resolves.toBeUndefined();
});

test("prefers process.env over the .env file", async () => {
  vi.stubEnv("FORGEJO_TOKEN", "from-process");
  vi.spyOn(fs, "readFile").mockResolvedValue("FORGEJO_TOKEN=from-file");
  const { readEnv } = await import("./env.ts");

  await expect(readEnv("FORGEJO_TOKEN")).resolves.toBe("from-process");
});

test("handles a missing .env file", async () => {
  vi.spyOn(fs, "readFile").mockRejectedValue(new Error("ENOENT"));
  const { readEnv } = await import("./env.ts");

  await expect(readEnv("FORGEJO_TOKEN")).resolves.toBeUndefined();
});
