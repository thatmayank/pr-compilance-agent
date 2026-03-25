import type { JiraTicket } from "../../types.js";

/** Estimated hours per story point. */
const HOURS_PER_STORY_POINT = 2;

export interface SmartCommitParts {
  /** The #comment directive: TICKET-KEY #comment <text> */
  comment: string;
  /** The #time directive: TICKET-KEY #time <duration> */
  time: string | null;
  /** The #transition directive: TICKET-KEY #in-review */
  transition: string;
  /** Full Smart Commit string combining all directives */
  full: string;
}

/**
 * Build Jira Smart Commit strings from a ticket and a change summary.
 *
 * Smart Commits allow Bitbucket to update Jira tickets automatically when
 * commits are pushed. Format:
 *   TICKET-KEY #comment <message> #time <duration> #<transition>
 *
 * @param ticket      The Jira ticket data
 * @param changeSummary   Short description of the change for the #comment
 * @param transition  Target transition name (default: "in-review")
 */
export function buildSmartCommit(
  ticket: JiraTicket,
  changeSummary: string,
  transition = "in-review",
): SmartCommitParts {
  const comment = `${ticket.key} #comment ${changeSummary}`;

  // Estimate time from story points: 1 SP ≈ 2h
  let time: string | null = null;
  if (ticket.storyPoints !== null && ticket.storyPoints > 0) {
    const hours = ticket.storyPoints * HOURS_PER_STORY_POINT;
    time = `${ticket.key} #time ${hours}h`;
  }

  const transitionDirective = `${ticket.key} #${transition}`;

  // Combine into a single Smart Commit line
  const parts = [comment];
  if (time) parts.push(time);
  parts.push(transitionDirective);

  return {
    comment,
    time,
    transition: transitionDirective,
    full: parts.join(" "),
  };
}

/**
 * Format a complete squash-merge commit message with Smart Commit directives.
 *
 * Output format:
 *   TICKET-KEY <type>: <title>
 *
 *   <body>
 *
 *   TICKET-KEY #comment <summary> #time <est> #in-review
 */
export function formatCommitMessage(
  ticket: JiraTicket,
  type: string,
  title: string,
  body: string,
): string {
  const headline = `${ticket.key} ${type}: ${title}`;

  const smartParts = buildSmartCommit(ticket, title);

  const sections = [headline, "", body, "", smartParts.full];
  return sections.join("\n");
}
