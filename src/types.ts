// ---------------------------------------------------------------------------
// Raw ATIF (Agent Trajectory Interchange Format) shapes, as they appear in a
// Harbor `*.trajectory.json` file. Only the fields the viewer uses are typed;
// everything else is tolerated via index signatures.
//
// Spec: https://github.com/harbor-framework/harbor/blob/main/rfcs/0001-trajectory-format.md
// ---------------------------------------------------------------------------

/** A single text/image part of a multimodal `message` / observation `content`. */
export interface ContentPartText {
  type: 'text'
  text: string
}
export interface ContentPartImage {
  type: 'image'
  source?: { media_type?: string; path?: string }
}
export type ContentPart = ContentPartText | ContentPartImage

/** `message` (Step) and `content` (ObservationResult) are string-or-array. */
export type AtifContent = string | ContentPart[]

export interface AtifToolCall {
  tool_call_id: string
  function_name: string
  arguments: Record<string, unknown>
  extra?: Record<string, unknown>
}

/** A reference to a delegated subagent trajectory (embedded or external file). */
export interface SubagentTrajectoryRef {
  trajectory_id?: string
  trajectory_path?: string
  session_id?: string
  extra?: { summary?: string; [key: string]: unknown }
}

export interface AtifObservationResult {
  source_call_id?: string
  content?: AtifContent
  subagent_trajectory_ref?: SubagentTrajectoryRef[]
  extra?: Record<string, unknown>
}

export interface AtifObservation {
  results: AtifObservationResult[]
}

export interface AtifMetrics {
  prompt_tokens?: number
  completion_tokens?: number
  cached_tokens?: number
  cost_usd?: number
  extra?: Record<string, unknown>
  [key: string]: unknown
}

export interface AtifContextManagement {
  type?: string
  boundary?: string
}

export interface AtifStep {
  step_id: number
  timestamp?: string
  source: 'system' | 'user' | 'agent' | string
  model_name?: string
  reasoning_effort?: string | number
  message: AtifContent
  reasoning_content?: string
  tool_calls?: AtifToolCall[]
  observation?: AtifObservation
  metrics?: AtifMetrics
  llm_call_count?: number
  is_copied_context?: boolean
  extra?: {
    context_management?: AtifContextManagement
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface AtifAgent {
  name: string
  version: string
  model_name?: string
  tool_definitions?: unknown[]
  extra?: Record<string, unknown>
}

export interface AtifFinalMetrics {
  total_prompt_tokens?: number
  total_completion_tokens?: number
  total_cached_tokens?: number
  total_cost_usd?: number
  total_steps?: number
  extra?: Record<string, unknown>
}

export interface AtifTrajectory {
  schema_version?: string
  session_id?: string
  trajectory_id?: string
  agent: AtifAgent
  steps: AtifStep[]
  notes?: string
  final_metrics?: AtifFinalMetrics
  continued_trajectory_ref?: string
  extra?: Record<string, unknown>
  subagent_trajectories?: AtifTrajectory[]
  [key: string]: unknown
}

// ---------------------------------------------------------------------------
// Normalized timeline the UI renders
// ---------------------------------------------------------------------------

export interface UserTextEvent {
  kind: 'user-text'
  id: string
  stepId: number
  /** stable key used to attach annotations (translations): `step-<step_id>` */
  uuid: string
  text: string
  images: number
  timestamp?: string
}

export interface AssistantTextEvent {
  kind: 'assistant-text'
  id: string
  stepId: number
  /** stable key used to attach annotations (translations): `step-<step_id>` */
  uuid: string
  text: string
  images: number
  timestamp?: string
  model?: string
  reasoningEffort?: string
}

export interface ThinkingEvent {
  kind: 'thinking'
  id: string
  stepId: number
  text: string
  timestamp?: string
}

export interface ToolResult {
  content: string
  isError: boolean
  images: number
}

export interface ToolCallEvent {
  kind: 'tool-call'
  id: string
  stepId: number
  toolCallId: string
  /** function_name */
  name: string
  input: Record<string, unknown>
  result?: ToolResult
  timestamp?: string
  /** file path if this call edits/writes a file */
  filePath?: string
}

/** A leftover observation result not tied to a specific tool call. */
export interface ObservationEvent {
  kind: 'observation'
  id: string
  stepId: number
  text: string
  images: number
  subagentRefs?: SubagentTrajectoryRef[]
  timestamp?: string
}

export interface SystemEvent {
  kind: 'system'
  id: string
  stepId: number
  text: string
  timestamp?: string
  contextManagement?: AtifContextManagement
  subagentRefs?: SubagentTrajectoryRef[]
}

export type TimelineEvent =
  | UserTextEvent
  | AssistantTextEvent
  | ThinkingEvent
  | ToolCallEvent
  | ObservationEvent
  | SystemEvent

export interface SessionMeta {
  schemaVersion?: string
  sessionId?: string
  trajectoryId?: string
  agentName?: string
  agentVersion?: string
  model?: string
  cwd?: string
  gitBranch?: string
  notes?: string
  firstTimestamp?: string
  lastTimestamp?: string
}

export interface SessionStats {
  totalEvents: number
  userMessages: number
  assistantMessages: number
  toolCalls: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costUsd: number
}

export interface ModifiedFile {
  path: string
  /** anchor id of the first tool-call event that touched this file */
  firstEventId: string
  edits: number
}

/** A subagent trajectory embedded under the root, for drill-down navigation. */
export interface SubagentInfo {
  /** index in the parent's `subagent_trajectories` array */
  index: number
  trajectoryId?: string
  sessionId?: string
  agentName?: string
  agentVersion?: string
  stepCount: number
}

/** One discovered job when a folder of trajectories is opened (see the CLI). */
export interface JobInfo {
  id: string
  label: string
  model: string
  jobId: string
  status: string | null
  reward: Record<string, number> | null
  hasAnnotations: boolean
  hasPatch: boolean
}

export interface ParsedTrajectory {
  events: TimelineEvent[]
  meta: SessionMeta
  stats: SessionStats
  modifiedFiles: ModifiedFile[]
  subagents: SubagentInfo[]
  parseErrors: number
}
