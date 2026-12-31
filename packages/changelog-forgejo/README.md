# @changesets/changelog-forgejo

[![Open on npmx.dev](https://npmx.dev/api/registry/badge/version/@changesets/changelog-forgejo?name=true)](https://npmx.dev/package/@changesets/changelog-forgejo)
[![View changelog](https://npmx.dev/api/registry/badge/version/@changesets/cli?color=229fe4&value=View+changelog&label=+)](./CHANGELOG.md)

A [changelog generator](https://changesets.dev/guide/customize-changelog-format) for Changesets that links to [Forgejo](https://forgejo.org) commits, PRs, and authors.

## Usage

The `@changesets/changelog-forgejo` package requires a `FORGEJO_TOKEN` with the `read:repository` scope. Create one at `https://<your-server>/user/settings/applications` and add it to your `.env` file:

```bash
FORGEJO_TOKEN=token_here
```

Then you can use it in the [`changelog`](https://changesets.dev/guide/config#changelog) option:

```json [.changeset/config.json]
{
  "changelog": [
    "@changesets/changelog-forgejo",
    { "serverUrl": "https://forgejo.example.com", "repo": "owner/repo" }
  ]
}
```

In Forgejo Actions, Forgejo Runner 7 and later [automatically set](https://forgejo.org/docs/latest/user/actions/reference/) `FORGEJO_TOKEN`, `FORGEJO_SERVER_URL` and `FORGEJO_REPOSITORY`, so you can omit the token and both options if you are only running there.

This formatter also supports [overrides](https://changesets.dev/guide/writing-changesets#overrides-changesets-changelog-github-only) for certain values in the output.

> [!NOTE]
> Forgejo looks up the PR of a commit by the PR's merge commit. If the commit that added a changeset is not the one recorded as the merge commit of its PR, for example because the PR was merged with a merge commit or rebased with several commits, the PR may be missing from the changelog line and the author of the commit is credited instead. Squash merging avoids this, or you can set the `pr` override.

If the repository or the PR of an override cannot be found, generating the changelog fails with an error. If only the commit cannot be found, for example because it has not been pushed yet, the entry is generated without its PR and commit links and without the author looked up from them.

## Options

### `serverUrl`

- **Type:** `string`
- **Default:** `process.env.FORGEJO_SERVER_URL`

Specify the URL of your Forgejo server, including the sub-path if it is served from one, such as `https://example.com/git`. There is no default server. The `GITHUB_*` environment variables are not used.

### `repo`

- **Type:** `string`
- **Default:** `process.env.FORGEJO_REPOSITORY`

Specify the `<org>/<repo>` slug of your Forgejo repository. If you intend to run this locally, specify the option explicitly or set the `FORGEJO_REPOSITORY` environment variable.

### `disableThanks`

- **Type:** `boolean`
- **Default:** `false`

Set `true` to drop the `"Thanks [@user]!"` attribution from each line.

> [!NOTE]
> It is recommended to not set `"disableThanks": true` when using the `template` option as the `{authors}` token would return an empty string, which could lead to unexpected results.

### `template`

- **Type:** `string`
- **Experimental**

> [!WARNING]
> **Experimental.** The `template` option and its token syntax may change in any release, including a patch. If you rely on it, pin the exact `@changesets/changelog-forgejo` version.

This option allows you to customize the format that should be used for the generation of a single changelog line. For example, the default template generates this Markdown:

```md
- [#123](https://forgejo.example.com/<org>/<repo>/pulls/123) [`a1b2c3d`](https://forgejo.example.com/<org>/<repo>/commit/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0) Thanks [@user](https://forgejo.example.com/user)! - fix the thing
```

Each piece of information can be dynamically represented with [tokens](#tokens). The above example can be represented as:

```
\n\n- {pull} {commit} Thanks {authors}! - {summary}
```

#### Tokens

The `template` option supports these tokens.

| Token       | Description                                                                                    | Example              |
| ----------- | ---------------------------------------------------------------------------------------------- | -------------------- |
| `{summary}` | The first line of the changeset Markdown content.                                              | `fix the thing`      |
| `{ref}`     | Link to either the PR or commit (if the changes were pushed directly). Wrapped in parenthesis. | `([#123](url))`      |
| `{pull}`    | Link to the PR if available.                                                                   | `[#123](url)`        |
| `{commit}`  | Link to the commit.                                                                            | ``[`abc1234`](url)`` |
| `{authors}` | Link to the Forgejo user profile of the main author of the commit (and PR).                    | `[@user](url)`       |

> [!NOTE]
> If a token is used and its data is absent, the token will generate an empty string. The continuation lines of a multi-line summary are also always appended below the template, indented by two spaces.

Examples:

| `template`                                              | Generated Markdown                                                            |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `"\n\n- {pull} {commit} Thanks {authors}! - {summary}"` | ``\n\n- [#123](url) [`abc1234`](url) Thanks [@user](url)! - fix the thing``   |
| `"\n\n- {summary} {ref}"`                               | `\n\n- fix the thing ([#123](url))` or ``- fix the thing ([`abc1234`](url))`` |
| `"\n\n- {summary} (thanks {authors}!)"`                 | `\n\n- fix the thing (thanks [@user](url)!)`                                  |
| `"\n\n- {summary} {pull}"`                              | `\n\n- fix the thing [#123](url)`                                             |
