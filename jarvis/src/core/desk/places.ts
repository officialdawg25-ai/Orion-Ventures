// Where one can go in JARVIS, and what each place is for. The menu, the spoken commands and the desk all read this list.
import type { Topic } from "./types";
export const PLACES = [
  { id: "intelligence", label: "Intelligence", about: "JARVIS itself: talk, ask, and see what it is doing" },
  { id: "portfolio", label: "Portfolio", about: "All companies, and how they stand" },
  { id: "workspaces", label: "Workspaces", about: "A room for each kind of work" },
  { id: "operations", label: "Operations", about: "What is broken, what was released, what waits for you" },
  { id: "research", label: "Research", about: "Evidence, where it came from, and where it disagrees" },
  { id: "memory", label: "Memory", about: "What JARVIS remembers, and how to make it forget" },
  { id: "communications", label: "Communications", about: "The conversation, and what it was answered with" },
  { id: "system", label: "System", about: "This device, its senses, and the record of actions" },
] as const;
export type Place = (typeof PLACES)[number]["id"];
export const ROOMS = [
  { id: "executive", label: "Executive", about: "The companies, what needs you, pending work and figures", heard: "executive|ceo|board" },
  { id: "engineering", label: "Engineering", about: "Releases, failing checks, code activity and structure", heard: "engineering|development|technical|tech" },
  { id: "financial", label: "Financial", about: "Reported sales and recorded AI spending", heard: "financial|finance|finances|money" },
  { id: "research", label: "Research", about: "Evidence with its sources, and where sources disagree", heard: "research" },
  { id: "communication", label: "Communication", about: "The conversation, approvals and the AI agents", heard: "communications?" },
] as const satisfies readonly { id: Topic; label: string; about: string; heard: string }[];
export type Room = (typeof ROOMS)[number]["id"];
export const isRoom = (t: Topic): t is Room => ROOMS.some((r) => r.id === t);
/** How a subject is asked for, when it is offered. */
export const WORDS: Partial<Record<Topic, string>> = { users: "Show the users", finance: "Show the revenue", errors: "Explain the errors", workflows: "Show the workflows", performance: "Show the performance", activity: "Show the activity", architecture: "Explain the architecture", deployment: "Show the deployments", timeline: "Show the timeline", database: "Investigate the database", portfolio: "Show the portfolio", operations: "Open operations", tasks: "Show pending tasks", agents: "Show the agents", costs: "Show the costs" };
/** Short names of the subjects, for the tabs of a company. */
export const SHORT: Partial<Record<Topic, string>> = { overview: "Overview", users: "Users", finance: "Revenue", errors: "Errors", workflows: "Workflows", performance: "Performance", activity: "Activity", architecture: "Architecture", deployment: "Deployments", timeline: "Timeline", database: "Database", portfolio: "Portfolio", operations: "Operations", tasks: "Tasks", agents: "AI agents", costs: "Costs", infrastructure: "Infrastructure" };
/** These belong to the group, whoever asks. */
export const GROUP: Topic[] = ["portfolio", "tasks", "agents", "costs", "communication"];
