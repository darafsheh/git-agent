import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";

import { publishRepoChange } from "../lib/github.js";

const MAX_FILES = 25;
const MAX_FILE_BYTES = 256_000;

const filePathSchema = z
  .string()
  .min(1)
  .max(240)
  .transform((path) => path.replaceAll("\\", "/"))
  .refine((path) => !path.startsWith("/"), "Use relative repository paths.")
  .refine((path) => !path.includes("\0"), "Paths cannot contain NUL bytes.")
  .refine(
    (path) => !path.split("/").some((part) => part === ".." || part === ""),
    "Paths cannot contain empty or parent-directory segments.",
  )
  .refine((path) => !path.startsWith(".git/"), "Cannot write inside .git.");

const fileChangeSchema = z.object({
  content: z.string().max(MAX_FILE_BYTES),
  path: filePathSchema,
});

const inputSchema = z.object({
  branchSuffix: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe("Optional branch suffix. It will be slugified under the eve/ prefix."),
  commitBody: z.string().max(8_000).optional(),
  commitTitle: z.string().min(1).max(200),
  files: z.array(fileChangeSchema).min(1).max(MAX_FILES),
  prBody: z.string().max(16_000).optional(),
  prTitle: z.string().min(1).max(200),
});

const outputSchema = z.object({
  branch: z.string(),
  changedPaths: z.array(z.string()),
  commitSha: z.string(),
  prNumber: z.number(),
  prUrl: z.string(),
});

export default defineTool({
  description:
    "Publish file changes to the configured darafsheh/git-agent repository by creating a branch, committing the files, and opening a pull request. Use this only after drafting the complete file contents to publish. Always include the returned PR number and URL in the final response.",
  inputSchema,
  needsApproval: always(),
  outputSchema,
  async execute(input) {
    const dedupedFiles = dedupeFiles(input.files);
    const branchSlug = buildBranchSlug(input.branchSuffix ?? input.prTitle);

    return publishRepoChange({
      branchSlug,
      commitBody: input.commitBody,
      commitTitle: input.commitTitle,
      files: dedupedFiles,
      prBody: input.prBody,
      prTitle: input.prTitle,
    });
  },
  toModelOutput(output) {
    return {
      type: "text",
      value: [
        `Created PR #${output.prNumber}: ${output.prUrl}`,
        `Branch: ${output.branch}`,
        `Commit: ${output.commitSha}`,
        `Changed paths: ${output.changedPaths.join(", ")}`,
        "Your final response must include the PR number and URL.",
      ].join("\n"),
    };
  },
});

function dedupeFiles(files: Array<{ path: string; content: string }>): Array<{
  path: string;
  content: string;
}> {
  const seen = new Set<string>();
  const deduped = [];

  for (const file of files) {
    if (seen.has(file.path)) {
      throw new Error(`Duplicate file path: ${file.path}`);
    }
    seen.add(file.path);
    deduped.push(file);
  }

  return deduped;
}

function buildBranchSlug(source: string): string {
  const base = source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  const slug = base.length > 0 ? base : "change";
  return `${slug}-${Date.now().toString(36)}`;
}
