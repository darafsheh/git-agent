import { connectSlackCredentials } from "@vercel/connect/eve";
import { slackChannel, type SlackChannelEvents } from "eve/channels/slack";

const progressEvents = {
  async "actions.requested"(eventData, channel) {
    const labels = eventData.actions.map(formatActionRequestLabel);
    const status =
      labels.length === 1
        ? `Working on ${labels[0]}...`
        : `Working on ${labels.length} actions: ${labels.join(", ")}...`;

    await channel.thread.startTyping(status);
    await postProgress(channel, status);
  },

  async "action.result"(eventData, channel) {
    const label = formatActionResultLabel(eventData.result);

    if (eventData.status === "completed") {
      const publishSummary = formatPublishRepoChangeSummary(eventData.result);
      await postProgress(channel, publishSummary ?? `Finished ${label}.`);
      return;
    }

    if (eventData.status === "rejected") {
      await postProgress(channel, `${label} was not approved.`);
      return;
    }

    const error = eventData.error?.message;
    await postProgress(channel, error ? `${label} failed: ${error}` : `${label} failed.`);
  },
} satisfies SlackChannelEvents;

export default slackChannel({
  credentials: connectSlackCredentials("slack/git-agent"),
  events: progressEvents,
});

type ActionRequestLike = {
  readonly input?: unknown;
  readonly kind: string;
  readonly name?: string;
  readonly remoteAgentName?: string;
  readonly subagentName?: string;
  readonly toolName?: string;
};

type ActionResultLike = {
  readonly kind: string;
  readonly name?: string;
  readonly output?: unknown;
  readonly subagentName?: string;
  readonly toolName?: string;
};

type ProgressChannel = Parameters<
  NonNullable<SlackChannelEvents["actions.requested"]>
>[1];

function formatActionRequestLabel(action: ActionRequestLike): string {
  switch (action.kind) {
    case "tool-call":
      return formatToolName(action.toolName ?? "tool");
    case "load-skill":
      return `loading ${extractSkillName(action.input) ?? "a skill"}`;
    case "subagent-call":
      return `subagent ${action.subagentName ?? action.name ?? "task"}`;
    case "remote-agent-call":
      return `remote agent ${action.remoteAgentName ?? action.name ?? "task"}`;
    default:
      return action.kind;
  }
}

function formatActionResultLabel(result: ActionResultLike): string {
  switch (result.kind) {
    case "tool-result":
      return formatToolName(result.toolName ?? "tool");
    case "load-skill-result":
      return `loading ${result.name ?? "skill"}`;
    case "subagent-result":
      return `subagent ${result.subagentName ?? "task"}`;
    default:
      return result.kind;
  }
}

function formatPublishRepoChangeSummary(result: ActionResultLike): string | undefined {
  if (result.kind !== "tool-result" || result.toolName !== "publish_repo_change") {
    return undefined;
  }

  const output = result.output;
  if (!isRecord(output)) return "Created a pull request.";

  const prNumber = typeof output.prNumber === "number" ? output.prNumber : undefined;
  const prUrl = typeof output.prUrl === "string" ? output.prUrl : undefined;
  const branch = typeof output.branch === "string" ? output.branch : undefined;

  if (prNumber !== undefined && prUrl !== undefined) {
    return branch
      ? `Created PR #${prNumber}: ${prUrl}\nBranch: \`${branch}\``
      : `Created PR #${prNumber}: ${prUrl}`;
  }

  return "Created a pull request.";
}

function extractSkillName(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined;

  for (const key of ["name", "skill", "skillName", "id"]) {
    const value = input[key];
    if (typeof value === "string" && value.length > 0) return value;
  }

  return undefined;
}

function formatToolName(toolName: string): string {
  if (toolName === "publish_repo_change") return "publishing repo changes";
  return toolName.replaceAll("_", " ");
}

async function postProgress(channel: ProgressChannel, message: string): Promise<void> {
  try {
    await channel.thread.post(message);
  } catch (error) {
    console.warn("Slack progress post failed", error);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
