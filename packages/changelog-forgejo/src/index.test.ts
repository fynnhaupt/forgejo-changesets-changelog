import { parseChangesetFile as parse } from "@changesets/parse";
import type { ModCompWithPackage } from "@changesets/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as forgejo from "./forgejo.ts";
import changelogFunctions from "./index.ts";

vi.mock("./forgejo.ts", { spy: true });

const { getReleaseLine, getDependencyReleaseLine } = changelogFunctions;

const serverUrl = "https://forgejo.example.com";
const repo = "owner/repo";
const defaultOpts = { serverUrl, repo };
const sha = "a085003d4c8ca284c116668d7217fb747802ed85";

const pull = `[#1613](${serverUrl}/${repo}/pulls/1613)`;
const commit = `[\`a085003\`](${serverUrl}/${repo}/commit/${sha})`;
const author = `[@Andarist](${serverUrl}/Andarist)`;
const prefix = `\n\n- ${pull} ${commit} Thanks ${author}! -`;

const issue = (n: number) => `[#${n}](${serverUrl}/${repo}/issues/${n})`;

beforeEach(() => {
  vi.stubEnv("FORGEJO_SERVER_URL", undefined);
  vi.stubEnv("FORGEJO_REPOSITORY", undefined);

  vi.mocked(forgejo.getCommitLinks).mockImplementation(async (r, ref) => ({
    commit: forgejo.commitLink(r, ref),
    pull: `[#1613](${r.serverUrl}/${r.repo}/pulls/1613)`,
    user: forgejo.userLink(r, "Andarist"),
  }));
  vi.mocked(forgejo.getPullRequestLinks).mockImplementation(
    async (r, index) => ({
      commit: forgejo.commitLink(r, sha),
      pull: `[#${index}](${r.serverUrl}/${r.repo}/pulls/${index})`,
      user: forgejo.userLink(r, "Andarist"),
    }),
  );
});

function createChangeset({
  content = "something",
  frontmatter = "",
}: { content?: string; frontmatter?: string } = {}) {
  const data = parse(`---\npkg: "minor"\n${frontmatter}\n---\n\n${content}`);
  return { ...data, id: "some-id", commit: sha as string | undefined };
}

const dependency: ModCompWithPackage = {
  name: "pkg",
  type: "patch",
  oldVersion: "0.0.1",
  newVersion: "1.0.0",
  changesets: [],
  dir: "/repo/pkg",
  packageJson: { name: "pkg", version: "0.0.1" },
};

describe("serverUrl and repo", () => {
  it("uses the environment variables when the options are absent", async () => {
    vi.stubEnv("FORGEJO_SERVER_URL", serverUrl);
    vi.stubEnv("FORGEJO_REPOSITORY", repo);

    await expect(
      getReleaseLine(createChangeset(), "minor", null),
    ).resolves.toBe(`${prefix} something\n`);
    await expect(
      getDependencyReleaseLine([createChangeset()], [dependency], null),
    ).resolves.toBe(`- Updated dependencies [${commit}]:\n  - pkg@1.0.0`);
  });

  it("prefers the options over the environment variables", async () => {
    vi.stubEnv("FORGEJO_SERVER_URL", "https://other.example.com");
    vi.stubEnv("FORGEJO_REPOSITORY", "other/repo");

    await expect(
      getReleaseLine(createChangeset(), "minor", defaultOpts),
    ).resolves.toBe(`${prefix} something\n`);
  });

  it("does not fall back to the GITHUB_* variables", async () => {
    vi.stubEnv("GITHUB_SERVER_URL", "https://github.com");
    vi.stubEnv("GITHUB_REPOSITORY", repo);

    await expect(
      getReleaseLine(createChangeset(), "minor", { repo }),
    ).rejects.toThrow("set the FORGEJO_SERVER_URL environment variable");
    await expect(
      getReleaseLine(createChangeset(), "minor", { serverUrl }),
    ).rejects.toThrow("set the FORGEJO_REPOSITORY environment variable");
  });

  it.each(["https://example.com/git", "https://example.com/git/"])(
    "supports a sub-path and a trailing slash (%s)",
    async (url) => {
      await expect(
        getReleaseLine(
          createChangeset({
            content: "fixes #42",
            frontmatter: "_:\n  author: foo\n  pr: 7\n  commit: abcdefg",
          }),
          "minor",
          { serverUrl: url, repo },
        ),
      ).resolves.toBe(
        "\n\n- [#7](https://example.com/git/owner/repo/pulls/7) [`abcdefg`](https://example.com/git/owner/repo/commit/abcdefg) Thanks [@foo](https://example.com/git/foo)! - fixes [#42](https://example.com/git/owner/repo/issues/42)\n",
      );
    },
  );

  it.each(["forgejo.example.com", "https://user:secret@example.com"])(
    "rejects the invalid server URL %s without repeating it",
    async (url) => {
      const error = await Promise.resolve(
        getReleaseLine(createChangeset(), "minor", { serverUrl: url, repo }),
      ).catch((e) => e);
      expect(error.message).toContain("Please pass a valid Forgejo server URL");
      expect(error.message).not.toContain("secret");
    },
  );

  it("rejects an invalid repo name", async () => {
    await expect(
      getReleaseLine(createChangeset(), "minor", {
        serverUrl,
        repo: `${serverUrl}/${repo}`,
      }),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: Please pass a valid Forgejo repository in the form of "userOrOrg/repoName". Received: "https://forgejo.example.com/owner/repo".]`,
    );
  });
});

describe("getDependencyReleaseLine", () => {
  it("returns an empty string without updated dependencies", async () => {
    await expect(
      getDependencyReleaseLine([createChangeset()], [], defaultOpts),
    ).resolves.toBe("");
  });

  it("falls back to the bare sha when the commit is not found", async () => {
    vi.mocked(forgejo.getCommitLinks).mockResolvedValue(undefined);

    await expect(
      getDependencyReleaseLine([createChangeset()], [dependency], defaultOpts),
    ).resolves.toBe("- Updated dependencies [`a085003`]:\n  - pkg@1.0.0");
  });
});

describe("missing data", () => {
  it("renders only the summary without a commit", async () => {
    await expect(
      getReleaseLine(
        { ...createChangeset(), commit: undefined },
        "minor",
        defaultOpts,
      ),
    ).resolves.toBe("\n\n- something\n");
  });

  it("renders only the summary when the commit is not found", async () => {
    vi.mocked(forgejo.getCommitLinks).mockResolvedValue(undefined);

    await expect(
      getReleaseLine(createChangeset(), "minor", defaultOpts),
    ).resolves.toBe("\n\n- something\n");
  });
});

describe("data overrides", () => {
  it.each([
    [
      "author",
      "author: foo",
      `${pull} ${commit} Thanks [@foo](${serverUrl}/foo)!`,
    ],
    [
      "multiple authors",
      "author: [foo, bar]",
      `${pull} ${commit} Thanks [@foo](${serverUrl}/foo), [@bar](${serverUrl}/bar)!`,
    ],
    [
      "commit",
      "commit: abcdefghij",
      `${pull} [\`abcdefg\`](${serverUrl}/${repo}/commit/abcdefghij) Thanks ${author}!`,
    ],
    [
      "pr",
      "pr: 1337",
      `[#1337](${serverUrl}/${repo}/pulls/1337) ${commit} Thanks ${author}!`,
    ],
    [
      "all",
      "author: foo\n  pr: 1337\n  commit: abcdefg",
      `[#1337](${serverUrl}/${repo}/pulls/1337) [\`abcdefg\`](${serverUrl}/${repo}/commit/abcdefg) Thanks [@foo](${serverUrl}/foo)!`,
    ],
  ])("uses the %s override", async (_, metadata, expected) => {
    await expect(
      getReleaseLine(
        createChangeset({ frontmatter: `_:\n  ${metadata}` }),
        "minor",
        defaultOpts,
      ),
    ).resolves.toBe(`\n\n- ${expected} - something\n`);
  });

  it("throws on invalid overrides", async () => {
    await expect(
      getReleaseLine(
        createChangeset({ frontmatter: `_:\n  pr: foo` }),
        "minor",
        defaultOpts,
      ),
    ).rejects.toThrow("Received invalid metadata overrides:\npr:");
  });
});

describe("linkify", () => {
  it.each([
    ["this fixes #42.", `this fixes ${issue(42)}.`],
    ["fixes #1234 and #5678", `fixes ${issue(1234)} and ${issue(5678)}`],
    [`see ${issue(1234)}`, `see ${issue(1234)}`],
    [
      "see [fix for #99](https://example.com)",
      "see [fix for #99](https://example.com)",
    ],
    ["foo#123", "foo#123"],
    ["see #0", "see #0"],
    ["#42 was fixed", `${issue(42)} was fixed`],
    ["fixed (#99)", `fixed (${issue(99)})`],
    [`fixes ${issue(1)} and #2`, `fixes ${issue(1)} and ${issue(2)}`],
  ])("renders %j", async (line, expected) => {
    await expect(
      getReleaseLine(
        createChangeset({ content: `${line}\n${line}` }),
        "minor",
        defaultOpts,
      ),
    ).resolves.toBe(`${prefix} ${expected}\n  ${expected}`);
  });
});

it("disables thanks if disableThanks is enabled", async () => {
  await expect(
    getReleaseLine(createChangeset(), "minor", {
      ...defaultOpts,
      disableThanks: true,
    }),
  ).resolves.toBe(`\n\n- ${pull} ${commit} - something\n`);
});

describe("template option", () => {
  // Includes the examples shown in the README so they cannot drift
  it.each([
    [
      "\n\n- {pull} {commit} Thanks {authors}! - {summary}",
      `\n\n- ${pull} ${commit} Thanks ${author}! - fix the thing\n`,
    ],
    ["\n\n- {summary} {ref}", `\n\n- fix the thing (${pull})\n`],
    [
      "\n\n- {summary} (thanks {authors}!)",
      `\n\n- fix the thing (thanks ${author}!)\n`,
    ],
    ["\n\n- {summary} {pull}", `\n\n- fix the thing ${pull}\n`],
  ])("renders %j", async (template, expected) => {
    await expect(
      getReleaseLine(createChangeset({ content: "fix the thing" }), "minor", {
        ...defaultOpts,
        template,
      }),
    ).resolves.toBe(expected);
  });

  it("templates the first line and indents the rest", async () => {
    await expect(
      getReleaseLine(
        createChangeset({ content: "first line\nsecond line" }),
        "minor",
        { ...defaultOpts, template: "\n- {summary} {ref}" },
      ),
    ).resolves.toBe(`\n- first line (${pull})\n  second line`);
  });

  it("trims a trailing space left by an empty trailing token", async () => {
    await expect(
      getReleaseLine({ ...createChangeset(), commit: undefined }, "minor", {
        ...defaultOpts,
        template: "\n- {summary} {ref}",
      }),
    ).resolves.toBe("\n- something\n");
  });
});
