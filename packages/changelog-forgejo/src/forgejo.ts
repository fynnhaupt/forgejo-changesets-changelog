import { readEnv } from "./env.ts";
import { mdLink } from "./utils.ts";

export interface ForgejoRepo {
  /** Base URL of the Forgejo server, without a trailing slash */
  serverUrl: string;
  /** `owner/name` */
  repo: string;
}

interface ForgejoUser {
  id: number;
  login: string;
}

interface ForgejoCommit {
  sha: string;
  author: ForgejoUser | null;
}

interface ForgejoPullRequest {
  number: number;
  user: ForgejoUser | null;
  merged: boolean;
  merge_commit_sha: string | null;
}

export interface ReleaseLinks {
  commit?: string;
  pull?: string;
  user?: string;
}

// Many release lines can refer to the same commit or pull request, so requests
// are cached by URL, which contains the server, the repo and what is requested.
const requestCache = new Map<string, Promise<unknown>>();

// Used by tests only
export function clearCache() {
  requestCache.clear();
}

async function getToken(serverUrl: string): Promise<string> {
  const token = (await readEnv("FORGEJO_TOKEN"))?.trim();
  if (!token) {
    throw new Error(
      `Please create a Forgejo access token at ${serverUrl}/user/settings/applications with the \`read:repository\` scope and add it as the FORGEJO_TOKEN environment variable`,
    );
  }
  // `fetch` would include the token in its error message
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new Error(
      "The FORGEJO_TOKEN environment variable contains characters that are not valid in an access token",
    );
  }
  return token;
}

async function request(url: string, token: string): Promise<unknown> {
  let response: Response;
  let body: string;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json", Authorization: `token ${token}` },
    });
    body = await response.text();
  } catch (e) {
    throw new Error(`Failed to fetch data from Forgejo (GET ${url})`, {
      cause: e,
    });
  }

  if (response.status === 404) return undefined;

  if (!response.ok) {
    const details = body.replaceAll(token, "***").slice(0, 500);
    throw new Error(
      `Failed to fetch data from Forgejo (GET ${url}): ${response.status} ${response.statusText}\n${details}`.trimEnd(),
    );
  }

  try {
    return JSON.parse(body);
  } catch {
    // The parse error is not used as the cause because it quotes the response
    throw new Error(
      `Failed to parse data from Forgejo (GET ${url}): ${response.status} response is not valid JSON`,
    );
  }
}

async function load<T>(
  { serverUrl, repo }: ForgejoRepo,
  path = "",
): Promise<T | undefined> {
  const token = await getToken(serverUrl);
  const url = `${serverUrl}/api/v1/repos/${repo}${path}`;

  let result = requestCache.get(url);
  if (!result) {
    result = request(url, token);
    requestCache.set(url, result);
  }
  return result as Promise<T | undefined>;
}

export function commitLink({ serverUrl, repo }: ForgejoRepo, sha: string) {
  return mdLink(`\`${sha.slice(0, 7)}\``, serverUrl, repo, "commit", sha);
}

export function userLink({ serverUrl }: ForgejoRepo, login: string) {
  return mdLink(`@${login}`, serverUrl, login);
}

function authorLink(repo: ForgejoRepo, user: ForgejoUser | null | undefined) {
  // Deleted ("Ghost") and system users have no profile and no positive id
  return user && user.id > 0 ? userLink(repo, user.login) : undefined;
}

function pullLink({ serverUrl, repo }: ForgejoRepo, index: number) {
  return mdLink(`#${index}`, serverUrl, repo, "pulls", `${index}`);
}

/**
 * Get the links for a commit and the pull request that it merged. Returns
 * `undefined` if the commit is not found, for example because it is not pushed
 * yet. Throws if the repository is not found.
 */
export async function getCommitLinks(
  repo: ForgejoRepo,
  commitRef: string,
): Promise<ReleaseLinks | undefined> {
  const commit = await load<ForgejoCommit>(
    repo,
    `/git/commits/${encodeURIComponent(commitRef)}?stat=false&verification=false&files=false`,
  );
  if (commit == null) {
    // The status is also 404 if the repository is missing or not accessible,
    // which would otherwise silently drop the links of every line
    if ((await load(repo)) == null) {
      throw new Error(
        `Could not find the repository "${repo.repo}" on ${repo.serverUrl}. Check the \`serverUrl\` and \`repo\` options, and that the FORGEJO_TOKEN has access to the repository and the \`read:repository\` scope.`,
      );
    }
    return;
  }

  // This endpoint only finds pull requests by their full merge commit sha
  const pull = await load<ForgejoPullRequest>(
    repo,
    `/commits/${commit.sha}/pull`,
  );

  return {
    commit: commitLink(repo, commit.sha),
    pull: pull && pullLink(repo, pull.number),
    user: authorLink(repo, pull?.user) ?? authorLink(repo, commit.author),
  };
}

/**
 * Get the links for a pull request and its merge commit. Throws if the pull
 * request is not found.
 */
export async function getPullRequestLinks(
  repo: ForgejoRepo,
  index: number,
): Promise<ReleaseLinks> {
  const pull = await load<ForgejoPullRequest>(repo, `/pulls/${index}`);
  if (pull == null) {
    throw new Error(
      `Could not find pull request #${index} in the repository "${repo.repo}" on ${repo.serverUrl}. Check that it exists, and that the FORGEJO_TOKEN has access to the repository and the \`read:repository\` scope.`,
    );
  }

  return {
    commit:
      pull.merged && pull.merge_commit_sha
        ? commitLink(repo, pull.merge_commit_sha)
        : undefined,
    pull: pullLink(repo, pull.number),
    user: authorLink(repo, pull.user),
  };
}
