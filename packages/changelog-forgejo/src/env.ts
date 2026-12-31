import fs from "node:fs/promises";
import path from "node:path";
import util from "node:util";

async function readEnvFile(): Promise<NodeJS.Dict<string>> {
  const envFile = path.resolve(process.cwd(), ".env");
  let content: string | undefined;
  try {
    content = await fs.readFile(envFile, "utf-8");
  } catch {
    return {};
  }
  return util.parseEnv(content);
}

let cachedEnv: ReturnType<typeof readEnvFile> | undefined;
function readEnvFileCached() {
  cachedEnv ??= readEnvFile();
  return cachedEnv;
}

// The GITHUB_* variables are deliberately not used as fallbacks. On GitHub they
// would point the links, or worse the token, at the wrong server.
export async function readEnv(
  name: "FORGEJO_SERVER_URL" | "FORGEJO_REPOSITORY" | "FORGEJO_TOKEN",
): Promise<string | undefined> {
  return process.env[name] || (await readEnvFileCached())[name];
}
