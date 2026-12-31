import { parseChangesetFile as parse } from "@changesets/parse";
import nock from "nock";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearCache } from "./forgejo.ts";
import changelogFunctions from "./index.ts";

// Unlike index.test.ts, only the HTTP requests are mocked here

const { getReleaseLine, getDependencyReleaseLine } = changelogFunctions;

const origin = "https://forgejo.example.com";
const options = { serverUrl: `${origin}/git/`, repo: "owner/repo" };
const web = `${origin}/git/owner/repo`;
const api = "/git/api/v1/repos/owner/repo";
const sha = "a085003d4c8ca284c116668d7217fb747802ed85";
const commitPath = `${api}/git/commits/${sha}?stat=false&verification=false&files=false`;

const commitData = { sha, author: { id: 1, login: "committer" } };
const pullData = {
  number: 7,
  user: { id: 2, login: "opener" },
  merged: true,
  merge_commit_sha: sha,
};

function createChangeset(frontmatter = "") {
  const data = parse(`---\npkg: minor\n${frontmatter}\n---\n\nfixes #42`);
  return { ...data, id: "some-id", commit: sha };
}

const dependency = {
  name: "pkg",
  type: "patch" as const,
  oldVersion: "0.0.1",
  newVersion: "1.0.0",
  changesets: [],
  dir: "/repo/pkg",
  packageJson: { name: "pkg", version: "0.0.1" },
};

beforeEach(() => {
  vi.stubEnv("FORGEJO_TOKEN", "token");
  nock.disableNetConnect();
});

afterEach(() => {
  clearCache();
  nock.cleanAll();
  nock.enableNetConnect();
});

it("renders release and dependency lines from the same requests", async () => {
  nock(origin)
    .get(commitPath)
    .reply(200, commitData)
    .get(`${api}/commits/${sha}/pull`)
    .reply(200, pullData);

  await expect(
    getReleaseLine(createChangeset(), "minor", options),
  ).resolves.toBe(
    `\n\n- [#7](${web}/pulls/7) [\`a085003\`](${web}/commit/${sha}) Thanks [@opener](${origin}/git/opener)! - fixes [#42](${web}/issues/42)\n`,
  );
  await expect(
    getDependencyReleaseLine([createChangeset()], [dependency], options),
  ).resolves.toBe(
    `- Updated dependencies [[\`a085003\`](${web}/commit/${sha})]:\n  - pkg@1.0.0`,
  );
});

it("renders the pr override", async () => {
  nock(origin).get(`${api}/pulls/7`).reply(200, pullData);

  await expect(
    getReleaseLine(createChangeset("_:\n  pr: 7"), "minor", options),
  ).resolves.toBe(
    `\n\n- [#7](${web}/pulls/7) [\`a085003\`](${web}/commit/${sha}) Thanks [@opener](${origin}/git/opener)! - fixes [#42](${web}/issues/42)\n`,
  );
});

it("throws when the pr override is not found", async () => {
  nock(origin).get(`${api}/pulls/7`).reply(404);

  await expect(
    getReleaseLine(createChangeset("_:\n  pr: 7"), "minor", options),
  ).rejects.toThrow("Could not find pull request #7");
});

it("renders lines without links when only the commit is not found", async () => {
  // Each request is answered once, so the repository check has to be cached
  nock(origin).get(commitPath).reply(404).get(api).reply(200, { id: 1 });

  await expect(
    getReleaseLine(createChangeset(), "minor", options),
  ).resolves.toBe(`\n\n- fixes [#42](${web}/issues/42)\n`);
  await expect(
    getDependencyReleaseLine([createChangeset()], [dependency], options),
  ).resolves.toBe("- Updated dependencies [`a085003`]:\n  - pkg@1.0.0");
});

it("throws when the repository is not found", async () => {
  nock(origin).get(commitPath).reply(404).get(api).reply(404);

  const message = `Could not find the repository "owner/repo" on ${origin}/git.`;
  await expect(
    getReleaseLine(createChangeset(), "minor", options),
  ).rejects.toThrow(message);
  await expect(
    getDependencyReleaseLine([createChangeset()], [dependency], options),
  ).rejects.toThrow(message);
});
