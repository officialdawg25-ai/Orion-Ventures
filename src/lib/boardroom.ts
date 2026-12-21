import { supabase } from "./supabase";

// ---------------------------------------------------------------- types

export type Company = { id: string; code: string; name: string; company_role: "holding" | "operating"; infrastructure_ref: string | null; infrastructure_verification: string };

export type OperationalStatus = "ONLINE" | "IDLE" | "THINKING" | "EXECUTING" | "WAITING" | "BLOCKED" | "ERROR" | "OFFLINE";

export type ExecutiveAgent = {
  id: string; company_id: string; role_key: string; display_name: string; title: string; department: string;
  mandate: string; responsibilities: string[]; supervisor_agent_id: string | null; model_tier: string;
  max_authority_level: number; configuration_status: "unconfigured" | "configured" | "suspended" | "retired";
  availability: "available" | "unavailable"; unavailability_reason: string;
  agent_kind: "executive" | "orchestrator" | "operator"; team_department: string | null;
};

export type AgentStatusRow = {
  agent_id: string; operational_status: OperationalStatus; last_model_activity_at: string | null;
  last_successful_execution_at: string | null; verified_executions: number; failed_executions: number; open_action_items: number;
};

export type Meeting = {
  id: string; title: string; objective: string; description: string; category: string; priority: string; desired_outcome: string;
  status: "scheduled" | "in_progress" | "completed" | "cancelled"; is_emergency: boolean; scheduled_start: string;
  expected_duration_minutes: number; recurrence: string; max_discussion_rounds: number; started_at: string | null; ended_at: string | null;
  cancelled_reason: string;
};

export type Participant = { id: string; meeting_id: string; agent_id: string; invite_status: "invited" | "unavailable" | "removed"; unavailability_reason: string; suggested_alternative_agent_id: string | null };
export type AgendaItem = { id: string; position: number; title: string; status: string };

export type MeetingMessage = {
  id: string; turn_id: string | null; round: number; speaker_kind: "founder" | "agent" | "coordinator" | "system";
  agent_id: string | null; message_type: string; content: string; structured: Record<string, unknown>; model_run_id: string | null; created_at: string;
};

export type MeetingTurn = { id: string; status: string; rounds_completed: number; failed_participants: { title: string; reason: string }[]; error_code: string | null; created_at: string };

export type Minutes = {
  id: string; version: number; summary: string; key_findings: string[]; disagreements: { topic: string; positions: string[] }[];
  recommendations: { decisions?: unknown[]; action_items?: ProposedActionItem[] }; outstanding_questions: string[]; created_at: string;
};
export type ProposedActionItem = { description: string; company_code: string; assignee_title: string; acceptance_criteria: string; authority_level: number };

export type BoardDecision = {
  id: string; decision_ref: string; meeting_id: string | null; company_id: string; description: string; expected_outcome: string;
  decision_owner_agent_id: string | null; authority_level: number; status: string; decided_at: string | null; decision_note: string; created_at: string;
};

export type ActionItem = {
  id: string; task_ref: string; company_id: string; meeting_id: string | null; decision_id: string | null; description: string;
  assigned_agent_id: string | null; supervising_agent_id: string | null; priority: string; deadline: string | null;
  authority_level: number; expected_deliverable: string; acceptance_criteria: string; status: string; status_reason: string; created_at: string;
};

export type TaskExecution = {
  id: string; action_item_id: string; agent_id: string; attempt: number; status: string; stage: string; attempted: string;
  succeeded_parts: string; failed_parts: string; missing_access: string; next_step: string; result_summary: string;
  output_reference: string | null; error_code: string | null; verification_status: string; started_at: string | null; ended_at: string | null;
};

export type ApprovalRequest = { id: string; subject_type: string; subject_id: string; authority_level: number; summary: string; status: string; created_at: string };

export type ModelRun = { id: string; agent_id: string | null; context_type: string; model: string; status: string; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null; error_code: string | null; started_at: string; ended_at: string | null };

export type Conversation = { id: string; agent_id: string; title: string; archived_at: string | null; updated_at: string };
export type ConversationMessage = { id: string; speaker_kind: "founder" | "agent" | "system"; content: string; structured: Record<string, unknown>; created_at: string };

export type NotificationRow = { id: string; kind: string; title: string; body: string; read_at: string | null; created_at: string };
export type MeetingTemplate = { template_key: string; title: string; category: string; recurrence: string; default_duration_minutes: number; participant_role_keys: string[]; objective: string };
export type GatewayStatus = { model_gateway: "configured" | "not_configured"; missing_configuration: string[]; budget: { monthly_cap_usd: number; reserved_usd: number; spent_usd: number; hard_stop: boolean } | null };

export const MEETING_CATEGORIES: { value: string; label: string }[] = [
  { value: "group_strategic_planning", label: "Group strategic planning" },
  { value: "financial_review", label: "Financial review" },
  { value: "operational_review", label: "Operational review" },
  { value: "business_development", label: "Business development" },
  { value: "marketing_strategy", label: "Marketing strategy" },
  { value: "technical_development", label: "Technical development" },
  { value: "project_review", label: "Project review" },
  { value: "crisis_management", label: "Crisis management" },
  { value: "intercompany_collaboration", label: "Intercompany collaboration" },
  { value: "performance_evaluation", label: "Performance evaluation" },
  { value: "executive_performance_review", label: "Executive performance review" },
  { value: "general_board_discussion", label: "General board discussion" },
];

// ---------------------------------------------------------------- helpers

function client() {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}

export async function rows<T>(promise: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await promise;
  if (error) throw error;
  return (data ?? []) as T[];
}

export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw error;
  return data as T;
}

// ---------------------------------------------------------------- reads

export const listCompanies = (pid: string) =>
  rows<Company>(client().from("companies").select("id, code, name, company_role, infrastructure_ref, infrastructure_verification").eq("portfolio_id", pid).order("company_role").order("name"));
export const listAgents = (pid: string) =>
  rows<ExecutiveAgent>(client().from("executive_agents").select("id, company_id, role_key, display_name, title, department, mandate, responsibilities, supervisor_agent_id, model_tier, max_authority_level, configuration_status, availability, unavailability_reason, agent_kind, team_department").eq("portfolio_id", pid).order("role_key"));
export const listAgentStatus = (pid: string) =>
  rows<AgentStatusRow>(client().from("agent_operational_status").select("agent_id, operational_status, last_model_activity_at, last_successful_execution_at, verified_executions, failed_executions, open_action_items").eq("portfolio_id", pid));
export const listMeetings = (pid: string) =>
  rows<Meeting>(client().from("meetings").select("*").eq("portfolio_id", pid).order("scheduled_start", { ascending: false }).limit(200));
export const listParticipants = (meetingId: string) =>
  rows<Participant>(client().from("meeting_participants").select("id, meeting_id, agent_id, invite_status, unavailability_reason, suggested_alternative_agent_id").eq("meeting_id", meetingId));
export const listAgenda = (meetingId: string) =>
  rows<AgendaItem>(client().from("meeting_agenda_items").select("id, position, title, status").eq("meeting_id", meetingId).order("position"));
export const listMeetingMessages = (meetingId: string) =>
  rows<MeetingMessage>(client().from("meeting_messages").select("id, turn_id, round, speaker_kind, agent_id, message_type, content, structured, model_run_id, created_at").eq("meeting_id", meetingId).order("created_at"));
export const listTurns = (meetingId: string) =>
  rows<MeetingTurn>(client().from("meeting_turns").select("id, status, rounds_completed, failed_participants, error_code, created_at").eq("meeting_id", meetingId).order("created_at"));
export const listMinutes = (meetingId: string) =>
  rows<Minutes>(client().from("meeting_minutes").select("*").eq("meeting_id", meetingId).order("version", { ascending: false }));
export const listDecisions = (pid: string) =>
  rows<BoardDecision>(client().from("board_decisions").select("*").eq("portfolio_id", pid).order("created_at", { ascending: false }));
export const listActionItems = (pid: string) =>
  rows<ActionItem>(client().from("action_items").select("*").eq("portfolio_id", pid).order("created_at", { ascending: false }));
export const listExecutions = (pid: string) =>
  rows<TaskExecution>(client().from("task_executions").select("*").eq("portfolio_id", pid).order("created_at", { ascending: false }).limit(200));
export const listApprovals = (pid: string) =>
  rows<ApprovalRequest>(client().from("approval_requests").select("id, subject_type, subject_id, authority_level, summary, status, created_at").eq("portfolio_id", pid).order("created_at", { ascending: false }));
export const listModelRuns = (pid: string) =>
  rows<ModelRun>(client().from("agent_model_runs").select("id, agent_id, context_type, model, status, input_tokens, output_tokens, cost_usd, error_code, started_at, ended_at").eq("portfolio_id", pid).order("started_at", { ascending: false }).limit(100));
export const listConversations = (pid: string, agentId: string) =>
  rows<Conversation>(client().from("agent_conversations").select("id, agent_id, title, archived_at, updated_at").eq("portfolio_id", pid).eq("agent_id", agentId).order("updated_at", { ascending: false }));
export const listConversationMessages = (conversationId: string) =>
  rows<ConversationMessage>(client().from("conversation_messages").select("id, speaker_kind, content, structured, created_at").eq("conversation_id", conversationId).order("created_at"));
export const listNotifications = (pid: string) =>
  rows<NotificationRow>(client().from("notifications").select("id, kind, title, body, read_at, created_at").eq("portfolio_id", pid).order("created_at", { ascending: false }).limit(30));
export const listTemplates = () =>
  rows<MeetingTemplate>(client().from("meeting_templates").select("*").order("title"));

// ---------------------------------------------------------------- writes

export const installGroup = (pid: string) => rpc<number>("boardroom_install_group", { p_portfolio_id: pid });

export async function setAgentConfiguration(agentId: string, patch: Partial<Pick<ExecutiveAgent, "configuration_status" | "availability" | "unavailability_reason">>) {
  const { error } = await client().from("executive_agents").update(patch).eq("id", agentId);
  if (error) throw error;
}

export type ScheduleInput = {
  portfolioId: string; title: string; objective: string; category: string; start: string; agentIds: string[];
  agenda: string[]; description: string; priority: string; desiredOutcome: string; durationMinutes: number;
  recurrence: string; emergency: boolean; maxRounds: number;
};
export const scheduleMeeting = (m: ScheduleInput) => rpc<string>("boardroom_schedule_meeting", {
  p_portfolio_id: m.portfolioId, p_title: m.title, p_objective: m.objective, p_category: m.category,
  p_scheduled_start: m.start, p_agent_ids: m.agentIds, p_agenda: m.agenda, p_description: m.description,
  p_priority: m.priority, p_desired_outcome: m.desiredOutcome, p_duration_minutes: m.durationMinutes,
  p_recurrence: m.recurrence, p_is_emergency: m.emergency, p_max_rounds: m.maxRounds,
});
export const rescheduleMeeting = (id: string, start: string, reason: string) => rpc<void>("boardroom_reschedule_meeting", { p_meeting_id: id, p_new_start: start, p_reason: reason });
export const cancelMeeting = (id: string, reason: string) => rpc<void>("boardroom_cancel_meeting", { p_meeting_id: id, p_reason: reason });
export const setMeetingStatus = (id: string, status: "in_progress" | "completed") => rpc<void>("boardroom_set_meeting_status", { p_meeting_id: id, p_status: status });
export const decide = (id: string, status: "approved" | "rejected" | "deferred" | "under_review", note: string) => rpc<void>("boardroom_decide", { p_decision_id: id, p_status: status, p_note: note });
export const decideApproval = (id: string, approve: boolean, note: string) => rpc<void>("boardroom_decide_approval", { p_approval_id: id, p_approve: approve, p_note: note });
export const verifyExecution = (id: string, accept: boolean, note: string) => rpc<void>("boardroom_verify_execution", { p_execution_id: id, p_accept: accept, p_note: note });

export type ActionItemInput = {
  portfolioId: string; companyId: string; description: string; acceptanceCriteria: string; assignedAgentId: string | null;
  meetingId?: string | null; decisionId?: string | null; conversationId?: string | null; priority?: string; deadline?: string | null;
  authorityLevel: number; expectedDeliverable?: string;
};
export const createActionItem = (a: ActionItemInput) => rpc<string>("boardroom_create_action_item", {
  p_portfolio_id: a.portfolioId, p_company_id: a.companyId, p_description: a.description, p_acceptance_criteria: a.acceptanceCriteria,
  p_assigned_agent_id: a.assignedAgentId, p_supervising_agent_id: null, p_meeting_id: a.meetingId ?? null, p_decision_id: a.decisionId ?? null,
  p_conversation_id: a.conversationId ?? null, p_priority: a.priority ?? "normal", p_deadline: a.deadline ?? null,
  p_authority_level: a.authorityLevel, p_expected_deliverable: a.expectedDeliverable ?? "", p_required_tools: [],
});

export async function updateActionItem(id: string, patch: Partial<Pick<ActionItem, "status" | "status_reason" | "assigned_agent_id">>) {
  const { error } = await client().from("action_items").update(patch).eq("id", id);
  if (error) throw error;
}

export async function postFounderMessage(pid: string, meetingId: string, userId: string, content: string): Promise<string> {
  const { data, error } = await client().from("meeting_messages")
    .insert({ portfolio_id: pid, meeting_id: meetingId, speaker_kind: "founder", author_user_id: userId, message_type: "founder_prompt", content })
    .select("id").single();
  if (error) throw error;
  return data.id as string;
}

export async function createConversation(pid: string, agentId: string, userId: string, title: string): Promise<string> {
  const { data, error } = await client().from("agent_conversations").insert({ portfolio_id: pid, agent_id: agentId, title, created_by: userId }).select("id").single();
  if (error) throw error;
  return data.id as string;
}

export async function updateConversation(id: string, patch: { title?: string; archived_at?: string | null }) {
  const { error } = await client().from("agent_conversations").update(patch).eq("id", id);
  if (error) throw error;
}

export async function postConversationMessage(pid: string, conversationId: string, userId: string, content: string): Promise<string> {
  const { data, error } = await client().from("conversation_messages")
    .insert({ portfolio_id: pid, conversation_id: conversationId, speaker_kind: "founder", author_user_id: userId, content }).select("id").single();
  if (error) throw error;
  return data.id as string;
}

export async function markNotificationRead(id: string) {
  const { error } = await client().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

// ---------------------------------------------------------------- server orchestrator

export type InvokeResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string; detail?: Record<string, unknown> };

export async function invokeBoardroom(body: Record<string, unknown>): Promise<InvokeResult> {
  const { data, error } = await client().functions.invoke("boardroom", { body });
  if (!error) return { ok: true, data: (data ?? {}) as Record<string, unknown> };
  // Surface the server's explicit reason (e.g. model_gateway_not_configured) instead of a generic failure.
  let detail: Record<string, unknown> | undefined;
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === "function") {
    try { detail = await ctx.json(); } catch { detail = undefined; }
  }
  return { ok: false, error: String(detail?.error ?? (error as Error).message ?? "boardroom_unreachable"), detail };
}

export const gatewayStatus = async (pid: string): Promise<GatewayStatus | null> => {
  const res = await invokeBoardroom({ action: "status", portfolio_id: pid });
  return res.ok ? (res.data as unknown as GatewayStatus) : null;
};
