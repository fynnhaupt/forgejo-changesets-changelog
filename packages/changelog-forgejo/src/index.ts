import type { ChangelogFunctions } from "@changesets/types";
import { type InferOutput, safeParse } from "valibot";
import { readEnv } from "./env.ts";
import {
  commitLink,
  type ForgejoRepo,
  getCommitLinks,
  getPullRequestLinks,
  type ReleaseLinks,
  userLink,
} from "./forgejo.ts";
import { MetadataSchema } from "./metadata.ts";
import { buildReleaseLineTokens, renderTemplate } from "./render-template.ts";
import { mdLink } from "./utils.ts";

const arrayify = <T>(input: T | T[] | null | undefined): T[] | null =>
  input != null ? (Array.isArray(input) ? input : [input]) : null;

const ISSUE_REF_REGEX = /\[.*?\]\(.*?\)|\B#([1-9]\d*)\b/g;
const REPO_REGEX = /^[\w.-]+\/[\w.-]+$/;
// Credentials are rejected because the URL ends up in the changelog
const SERVER_URL_REGEX = /^https?:\/\/[^\s@?#]+$/;

function verifyMetadata(input: unknown): InferOutput<typeof MetadataSchema> {
  const result = safeParse(MetadataSchema, input);
  if (!result.success) {
    const issueLines = result.issues
      .map(
        (issue) =>
          `${issue.path?.map((p) => p.key)?.join(".") || "."}: ${issue.message}`,
      )
      .join("\n");
    throw new Error(`Received invalid metadata overrides:\n${issueLines}`);
  }

  return result.output;
}

// "match what you skip, capture what you want": the left alternative
// consumes markdown links so the right alternative only matches bare refs
function linkifyIssueRefs(
  line: string,
  { serverUrl, repo }: ForgejoRepo,
): string {
  return line.replace(ISSUE_REF_REGEX, (match, issue) =>
    // PRs and issues share their numbers on Forgejo, and it redirects from
    // /issues/1234 to /pulls/1234 when necessary
    issue ? mdLink(`#${issue}`, `${serverUrl}/${repo}/issues/${issue}`) : match,
  );
}

async function readOption(
  options: null | Record<string, unknown>,
  name: "serverUrl" | "repo",
  envName: "FORGEJO_SERVER_URL" | "FORGEJO_REPOSITORY",
): Promise<string | undefined> {
  if (options && name in options) {
    const value = options[name];
    return typeof value === "string" ? value : undefined;
  }
  return readEnv(envName);
}

async function getForgejoRepo(
  options: null | Record<string, unknown>,
): Promise<ForgejoRepo> {
  const serverUrl = await readOption(
    options,
    "serverUrl",
    "FORGEJO_SERVER_URL",
  );
  if (!serverUrl) {
    throw new Error(
      'Please provide the URL of your Forgejo server to this changelog generator like this:\n"changelog": ["@changesets/changelog-forgejo", { "serverUrl": "https://forgejo.example.com", "repo": "org/repo" }]\nor set the FORGEJO_SERVER_URL environment variable.',
    );
  }
  if (!SERVER_URL_REGEX.test(serverUrl)) {
    throw new Error(
      'Please pass a valid Forgejo server URL in the form of "https://forgejo.example.com", without credentials, query or hash.',
    );
  }

  const repo = await readOption(options, "repo", "FORGEJO_REPOSITORY");
  if (!repo) {
    throw new Error(
      'Please provide a repo to this changelog generator like this:\n"changelog": ["@changesets/changelog-forgejo", { "serverUrl": "https://forgejo.example.com", "repo": "org/repo" }]\nor set the FORGEJO_REPOSITORY environment variable.',
    );
  }
  if (!REPO_REGEX.test(repo)) {
    throw new Error(
      `Please pass a valid Forgejo repository in the form of "userOrOrg/repoName". Received: ${JSON.stringify(repo)}.`,
    );
  }

  return { serverUrl: serverUrl.replace(/\/+$/, ""), repo };
}

const changelogFunctions: ChangelogFunctions = {
  getDependencyReleaseLine: async (
    changesets,
    dependenciesUpdated,
    options,
  ) => {
    const repo = await getForgejoRepo(options);
    if (dependenciesUpdated.length === 0) return "";

    const changesetLink = `- Updated dependencies [${(
      await Promise.all(
        changesets.map(async (cs) => {
          verifyMetadata(cs.metadata);

          if (cs.commit) {
            const links = await getCommitLinks(repo, cs.commit);
            return links?.commit ?? `\`${cs.commit.slice(0, 7)}\``;
          }
        }),
      )
    )
      .filter((_) => _)
      .join(", ")}]:`;

    const updatedDependenciesList = dependenciesUpdated.map(
      (dependency) => `  - ${dependency.name}@${dependency.newVersion}`,
    );

    return [changesetLink, ...updatedDependenciesList].join("\n");
  },
  getReleaseLine: async (changeset, _, options) => {
    const metadata = verifyMetadata(changeset.metadata);

    const repo = await getForgejoRepo(options);

    const [firstLine, ...futureLines] = changeset.summary
      .split("\n")
      .map((l) => l.trimEnd());

    let links: ReleaseLinks = {};

    if (metadata?.pr != null) {
      links = { ...(await getPullRequestLinks(repo, metadata.pr)) };

      if (metadata.commit != null) {
        links.commit = commitLink(repo, metadata.commit);
      }
    } else if (metadata?.commit || changeset.commit) {
      const commitToFetchFrom = metadata?.commit || changeset.commit!;
      links = (await getCommitLinks(repo, commitToFetchFrom)) ?? {};
    }

    const usersLinks = arrayify(metadata?.author)
      ?.map((user) => userLink(repo, user))
      .join(", ");
    const usersString =
      options?.disableThanks !== true ? (usersLinks ?? links.user) : null;

    const summaryLinked = linkifyIssueRefs(firstLine, repo);

    const continuation = futureLines
      .map((l) => `  ${linkifyIssueRefs(l, repo)}`)
      .join("\n");

    if (typeof options?.template === "string" && options.template.length > 0) {
      const tokens = buildReleaseLineTokens({
        summaryLinked,
        links,
        users: usersString,
      });
      // trimEnd so an empty trailing token (e.g. `{ref}` with no PR/commit)
      // leaves no dangling space - a trailing space in markdown is unsafe.
      const rendered = renderTemplate(options.template, tokens).trimEnd();
      return `${rendered}\n${continuation}`;
    }

    const prefix = [
      links.pull == null ? "" : ` ${links.pull}`,
      links.commit == null ? "" : ` ${links.commit}`,
      usersString == null ? "" : ` Thanks ${usersString}!`,
    ].join("");

    return `\n\n-${prefix ? `${prefix} -` : ""} ${summaryLinked}\n${continuation}`;
  },
};

// ChangelogFunctions require a default export
export default changelogFunctions;
