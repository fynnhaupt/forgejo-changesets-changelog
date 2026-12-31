import nock from "nock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCache, getCommitLinks, getPullRequestLinks } from "./forgejo.ts";

const origin = "https://forgejo.example.com";
const repo = { serverUrl: origin, repo: "owner/repo" };
const api = "/api/v1/repos/owner/repo";
const token = "secret-token";
const sha = "a085003d4c8ca284c116668d7217fb747802ed85";
const commitQuery = "?stat=false&verification=false&files=false";
const commitPath = `${api}/git/commits/${sha}${commitQuery}`;
const commitPullPath = `${api}/commits/${sha}/pull`;

const ghost = { id: -1, login: "Ghost" };
const commitData = {
  sha,
  author: { id: 1, login: "committer" },
};
const pullData = {
  number: 1613,
  user: { id: 2, login: "Andarist" },
  merged: true,
  merge_commit_sha: sha,
};

const commitLink = `[\`a085003\`](${origin}/owner/repo/commit/${sha})`;
const pullLink = `[#1613](${origin}/owner/repo/pulls/1613)`;

// Every interceptor replies once, so a repeated request fails the test
const server = () =>
  nock(origin, { reqheaders: { Authorization: `token ${token}` } });

const getError = async (): Promise<Error> => {
  const error = await getPullRequestLinks(repo, 1613).catch((e) => e);
  expect(error).toBeInstanceOf(Error);
  expect(error.message).not.toContain(token);
  return error;
};

beforeEach(() => {
  vi.stubEnv("FORGEJO_TOKEN", token);
  nock.disableNetConnect();
});

afterEach(() => {
  clearCache();
  nock.cleanAll();
  nock.enableNetConnect();
});

describe("getCommitLinks", () => {
  it("prefers the author of the pull request", async () => {
    server()
      .get(commitPath)
      .reply(200, commitData)
      .get(commitPullPath)
      .reply(200, pullData);

    await expect(getCommitLinks(repo, sha)).resolves.toEqual({
      commit: commitLink,
      pull: pullLink,
      user: `[@Andarist](${origin}/Andarist)`,
    });
  });

  it("resolves a short sha before looking up the pull request", async () => {
    server()
      .get(`${api}/git/commits/a085003${commitQuery}`)
      .reply(200, commitData)
      .get(commitPullPath)
      .reply(200, pullData);

    await expect(getCommitLinks(repo, "a085003")).resolves.toMatchObject({
      commit: commitLink,
      pull: pullLink,
    });
  });

  it("uses the commit author when there is no pull request", async () => {
    server()
      .get(commitPath)
      .reply(200, commitData)
      .get(commitPullPath)
      .reply(404, { message: "not found" });

    await expect(getCommitLinks(repo, sha)).resolves.toEqual({
      commit: commitLink,
      pull: undefined,
      user: `[@committer](${origin}/committer)`,
    });
  });

  it("uses the commit author when the pull request author was deleted", async () => {
    server()
      .get(commitPath)
      .reply(200, commitData)
      .get(commitPullPath)
      .reply(200, { ...pullData, user: ghost });

    await expect(getCommitLinks(repo, sha)).resolves.toMatchObject({
      user: `[@committer](${origin}/committer)`,
    });
  });

  it.each([null, ghost, { id: -2, login: "forgejo-actions" }])(
    "has no user for the author %j",
    async (author) => {
      server()
        .get(commitPath)
        .reply(200, { ...commitData, author })
        .get(commitPullPath)
        .reply(404);

      const links = await getCommitLinks(repo, sha);
      expect(links?.commit).toBe(commitLink);
      expect(links?.user).toBeUndefined();
    },
  );

  it("returns undefined when only the commit is not found", async () => {
    server().get(commitPath).reply(404).get(api).reply(200, { id: 1 });

    await expect(getCommitLinks(repo, sha)).resolves.toBeUndefined();
  });

  it("throws when the repository is not found", async () => {
    server().get(commitPath).reply(404).get(api).reply(404);

    await expect(
      getCommitLinks(repo, sha),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: Could not find the repository "owner/repo" on https://forgejo.example.com. Check the \`serverUrl\` and \`repo\` options, and that the FORGEJO_TOKEN has access to the repository and the \`read:repository\` scope.]`,
    );
  });

  it("supports a server on a sub-path", async () => {
    server()
      .get(`/git${commitPath}`)
      .reply(200, commitData)
      .get(`/git${commitPullPath}`)
      .reply(404);

    await expect(
      getCommitLinks({ ...repo, serverUrl: `${origin}/git` }, sha),
    ).resolves.toMatchObject({
      commit: `[\`a085003\`](${origin}/git/owner/repo/commit/${sha})`,
      user: `[@committer](${origin}/git/committer)`,
    });
  });
});

describe("getPullRequestLinks", () => {
  it("returns the links of a merged pull request", async () => {
    server().get(`${api}/pulls/1613`).reply(200, pullData);

    await expect(getPullRequestLinks(repo, 1613)).resolves.toEqual({
      commit: commitLink,
      pull: pullLink,
      user: `[@Andarist](${origin}/Andarist)`,
    });
  });

  it.each([
    { merged: false, merge_commit_sha: sha },
    { merged: true, merge_commit_sha: null },
  ])("has no commit for %j", async (data) => {
    server()
      .get(`${api}/pulls/1613`)
      .reply(200, { ...pullData, ...data });

    const links = await getPullRequestLinks(repo, 1613);
    expect(links.pull).toBe(pullLink);
    expect(links.commit).toBeUndefined();
  });

  it("throws when the pull request is not found", async () => {
    server().get(`${api}/pulls/1613`).reply(404);

    await expect(
      getPullRequestLinks(repo, 1613),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: Could not find pull request #1613 in the repository "owner/repo" on https://forgejo.example.com. Check that it exists, and that the FORGEJO_TOKEN has access to the repository and the \`read:repository\` scope.]`,
    );
  });
});

describe("cache", () => {
  it("shares requests for the same commit", async () => {
    server()
      .get(commitPath)
      .reply(200, commitData)
      .get(commitPullPath)
      .reply(200, pullData);

    const [first, second] = await Promise.all([
      getCommitLinks(repo, sha),
      getCommitLinks(repo, sha),
    ]);
    const third = await getCommitLinks(repo, sha);

    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(nock.isDone()).toBe(true);
  });

  it("does not share requests between repositories", async () => {
    server()
      .get(`${api}/pulls/1613`)
      .reply(200, pullData)
      .get("/api/v1/repos/other/repo/pulls/1613")
      .reply(200, { ...pullData, user: commitData.author });

    await expect(getPullRequestLinks(repo, 1613)).resolves.toMatchObject({
      user: `[@Andarist](${origin}/Andarist)`,
    });
    await expect(
      getPullRequestLinks({ ...repo, repo: "other/repo" }, 1613),
    ).resolves.toMatchObject({ user: `[@committer](${origin}/committer)` });
  });
});

describe("errors", () => {
  it("explains how to create a missing token", async () => {
    vi.stubEnv("FORGEJO_TOKEN", "");
    vi.stubEnv("GITHUB_TOKEN", token);

    expect((await getError()).message).toMatchInlineSnapshot(
      `"Please create a Forgejo access token at https://forgejo.example.com/user/settings/applications with the \`read:repository\` scope and add it as the FORGEJO_TOKEN environment variable"`,
    );
  });

  it("does not leak a token that is not a valid header value", async () => {
    vi.stubEnv("FORGEJO_TOKEN", `${token}\nfoo`);

    const error = await getError();
    expect(error.message).toContain("FORGEJO_TOKEN");
    expect(error.cause).toBeUndefined();
  });

  it("throws on an error status without leaking the token", async () => {
    server()
      .get(`${api}/pulls/1613`)
      .reply(403, { message: `${token} lacks the scope read:repository` });

    expect((await getError()).message).toMatchInlineSnapshot(`
      "Failed to fetch data from Forgejo (GET https://forgejo.example.com/api/v1/repos/owner/repo/pulls/1613): 403 Forbidden
      {"message":"*** lacks the scope read:repository"}"
    `);
  });

  it("throws on invalid JSON", async () => {
    server().get(`${api}/pulls/1613`).reply(200, "<html>");

    expect((await getError()).message).toMatchInlineSnapshot(
      `"Failed to parse data from Forgejo (GET https://forgejo.example.com/api/v1/repos/owner/repo/pulls/1613): 200 response is not valid JSON"`,
    );
  });

  it("throws on network errors", async () => {
    server().get(`${api}/pulls/1613`).replyWithError("connection refused");

    const error = await getError();
    expect(error.message).toMatchInlineSnapshot(
      `"Failed to fetch data from Forgejo (GET https://forgejo.example.com/api/v1/repos/owner/repo/pulls/1613)"`,
    );
    expect(error.cause).toBeDefined();
  });
});
