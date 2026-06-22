import { getToken } from "@vercel/connect";

const GITHUB_CONNECTOR = "github/shar-eve-test";
const GITHUB_API_VERSION = "2022-11-28";

export interface RepoTarget {
  owner: string;
  repo: string;
  defaultBranch: string;
}

export interface FileChange {
  path: string;
  content: string;
}

export interface PublishRepoChangeInput {
  branchSlug: string;
  commitTitle: string;
  commitBody?: string;
  prTitle: string;
  prBody?: string;
  files: FileChange[];
}

export interface PublishRepoChangeResult {
  branch: string;
  changedPaths: string[];
  commitSha: string;
  prNumber: number;
  prUrl: string;
}

export class GitHubApiError extends Error {
  readonly body: unknown;
  readonly method: string;
  readonly path: string;
  readonly status: number;

  constructor(input: {
    body: unknown;
    method: string;
    path: string;
    status: number;
  }) {
    super(`GitHub ${input.method} ${input.path} failed with HTTP ${input.status}.`);
    this.name = "GitHubApiError";
    this.body = input.body;
    this.method = input.method;
    this.path = input.path;
    this.status = input.status;
  }
}

interface GitHubRefResponse {
  object?: {
    sha?: string;
    type?: string;
  };
}

interface GitHubCommitResponse {
  tree?: {
    sha?: string;
  };
}

interface GitHubShaResponse {
  sha?: string;
}

interface GitHubPullRequestResponse {
  html_url?: string;
  number?: number;
}

type GitHubMethod = "GET" | "POST";

export function getRepoTarget(): RepoTarget {
  return {
    owner: process.env.GITHUB_TARGET_OWNER ?? "darafsheh",
    repo: process.env.GITHUB_TARGET_REPO ?? "git-agent",
    defaultBranch: process.env.GITHUB_TARGET_DEFAULT_BRANCH ?? "main",
  };
}

export async function publishRepoChange(
  input: PublishRepoChangeInput,
  target = getRepoTarget(),
): Promise<PublishRepoChangeResult> {
  const branch = `eve/${input.branchSlug}`;
  const token = await getGitHubToken(target);

  await assertBranchDoesNotExist({ target, token, branch });

  const baseRef = await githubRequest<GitHubRefResponse>({
    target,
    token,
    method: "GET",
    path: `/repos/${encodePath(target.owner)}/${encodePath(target.repo)}/git/ref/heads/${encodeRef(target.defaultBranch)}`,
  });
  const baseSha = requireString(baseRef.object?.sha, "base branch SHA");

  const baseCommit = await githubRequest<GitHubCommitResponse>({
    target,
    token,
    method: "GET",
    path: `/repos/${encodePath(target.owner)}/${encodePath(target.repo)}/git/commits/${baseSha}`,
  });
  const baseTreeSha = requireString(baseCommit.tree?.sha, "base tree SHA");

  const treeEntries = await Promise.all(
    input.files.map(async (file) => {
      const blob = await githubRequest<GitHubShaResponse>({
        target,
        token,
        method: "POST",
        path: `/repos/${encodePath(target.owner)}/${encodePath(target.repo)}/git/blobs`,
        body: {
          content: file.content,
          encoding: "utf-8",
        },
      });

      return {
        mode: "100644",
        path: file.path,
        sha: requireString(blob.sha, `blob SHA for ${file.path}`),
        type: "blob",
      };
    }),
  );

  const tree = await githubRequest<GitHubShaResponse>({
    target,
    token,
    method: "POST",
    path: `/repos/${encodePath(target.owner)}/${encodePath(target.repo)}/git/trees`,
    body: {
      base_tree: baseTreeSha,
      tree: treeEntries,
    },
  });
  const treeSha = requireString(tree.sha, "new tree SHA");

  const commit = await githubRequest<GitHubShaResponse>({
    target,
    token,
    method: "POST",
    path: `/repos/${encodePath(target.owner)}/${encodePath(target.repo)}/git/commits`,
    body: {
      message: formatCommitMessage(input.commitTitle, input.commitBody),
      parents: [baseSha],
      tree: treeSha,
    },
  });
  const commitSha = requireString(commit.sha, "new commit SHA");

  await githubRequest({
    target,
    token,
    method: "POST",
    path: `/repos/${encodePath(target.owner)}/${encodePath(target.repo)}/git/refs`,
    body: {
      ref: `refs/heads/${branch}`,
      sha: commitSha,
    },
  });

  const pr = await githubRequest<GitHubPullRequestResponse>({
    target,
    token,
    method: "POST",
    path: `/repos/${encodePath(target.owner)}/${encodePath(target.repo)}/pulls`,
    body: {
      base: target.defaultBranch,
      body: input.prBody ?? "",
      head: branch,
      title: input.prTitle,
    },
  });

  return {
    branch,
    changedPaths: input.files.map((file) => file.path),
    commitSha,
    prNumber: requireNumber(pr.number, "pull request number"),
    prUrl: requireString(pr.html_url, "pull request URL"),
  };
}

async function getGitHubToken(target: RepoTarget): Promise<string> {
  return getToken(GITHUB_CONNECTOR, {
    authorizationDetails: [
      {
        type: "github_app_installation",
        org: target.owner,
        repositories: target.repo,
      },
    ],
    subject: { type: "app" },
  });
}

async function assertBranchDoesNotExist(input: {
  target: RepoTarget;
  token: string;
  branch: string;
}): Promise<void> {
  try {
    await githubRequest({
      target: input.target,
      token: input.token,
      method: "GET",
      path: `/repos/${encodePath(input.target.owner)}/${encodePath(input.target.repo)}/git/ref/heads/${encodeRef(input.branch)}`,
    });
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return;
    throw error;
  }

  throw new Error(`Branch ${input.branch} already exists.`);
}

async function githubRequest<T = unknown>(input: {
  target: RepoTarget;
  token: string;
  method: GitHubMethod;
  path: string;
  body?: unknown;
}): Promise<T> {
  const response = await fetch(`https://api.github.com${input.path}`, {
    body: input.body === undefined ? undefined : JSON.stringify(input.body),
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${input.token}`,
      "x-github-api-version": GITHUB_API_VERSION,
      ...(input.body === undefined
        ? {}
        : { "content-type": "application/json; charset=utf-8" }),
    },
    method: input.method,
  });
  const body = await parseResponseBody(response);

  if (!response.ok) {
    throw new GitHubApiError({
      body,
      method: input.method,
      path: input.path,
      status: response.status,
    });
  }

  return body as T;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length === 0) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function formatCommitMessage(title: string, body: string | undefined): string {
  const trimmedBody = body?.trim();
  return trimmedBody ? `${title}\n\n${trimmedBody}` : title;
}

function requireString(value: unknown, label: string): string {
  if (typeof value === "string" && value.length > 0) return value;
  throw new Error(`GitHub response did not include ${label}.`);
}

function requireNumber(value: unknown, label: string): number {
  if (typeof value === "number") return value;
  throw new Error(`GitHub response did not include ${label}.`);
}

function encodePath(value: string): string {
  return encodeURIComponent(value);
}

function encodeRef(value: string): string {
  return value.split("/").map(encodePath).join("/");
}
