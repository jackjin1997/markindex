/**
 * A second agent runtime for the benchmark harness: OpenAI's Codex CLI in non-interactive mode (`codex exec`).
 *
 * The harness gives the agent one MCP server and nothing else. `--ignore-user-config` leaves out the user's
 * config.toml (other MCP servers, model and effort defaults); the built-in shell and the other optional tools are
 * switched off, so the agent can only reach the documents through the server under test. The sandbox is read-only.
 * Two things of the user's Codex home cannot be switched off by a flag and are part of the context unless the caller
 * points CODEX_HOME somewhere else or moves them away: the global AGENTS.md and the list of installed skills.
 *
 * The cost of a run is not reported by the CLI when it is used with a ChatGPT login, so `costUsd` is 0.
 */
import type { ClaudeOutput } from './claude-code.js'

export type CodexOutput = (Extract<ClaudeOutput, { ok: true }> & { toolCalls: number; otherToolCalls: number }) | Extract<ClaudeOutput, { ok: false }>

export interface CodexRun {
  prompt: string
  model: string
  /** `model_reasoning_effort`, e.g. "medium". */
  effort: string
  server: { name: string; command: string; args: string[] }
}

/** Features that would give the agent a way to the files other than the MCP server, or tools that have no use here. */
const DISABLED = ['shell_tool', 'unified_exec', 'plugins', 'apps', 'skill_search', 'multi_agent', 'image_generation', 'view_image', 'tool_suggest']

/** TOML and JSON agree on double-quoted strings and arrays of them for the characters a path can hold. */
const toml = (v: string | string[]) => JSON.stringify(v)

export function codexArgs(r: CodexRun): string[] {
  return [
    'exec',
    '--ignore-user-config',
    '--skip-git-repo-check',
    '--ephemeral',
    '--sandbox', 'read-only',
    '--json',
    ...DISABLED.flatMap((f) => ['--disable', f]),
    '-c', `mcp_servers.${r.server.name}.command=${toml(r.server.command)}`,
    '-c', `mcp_servers.${r.server.name}.args=${toml(r.server.args)}`,
    '-c', `model_reasoning_effort=${toml(r.effort)}`,
    '-m', r.model,
    r.prompt,
  ]
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

/**
 * Reads the JSONL events of `codex exec --json`. The answer is the last agent message. `turns` is the number of MCP
 * tool calls plus one, the closest counterpart of Claude Code's turn count; `tokens` adds input and output tokens of
 * every turn. Items of type `error` are warnings (for example about the skills budget); a `turn.failed` event, a
 * top-level `error` event without any answer, or no agent message at all make the run fail.
 */
export function parseCodexOutput(stdout: string): CodexOutput {
  let result: string | undefined
  let toolCalls = 0
  let otherToolCalls = 0
  let tokens = 0
  let failure: string | undefined
  for (const l of stdout.split('\n')) {
    if (!l.trim().startsWith('{')) continue
    let e: Record<string, unknown>
    try {
      e = JSON.parse(l) as Record<string, unknown>
    } catch {
      continue
    }
    const item = (e.item ?? {}) as Record<string, unknown>
    if (e.type === 'item.completed') {
      if (item.type === 'agent_message' && typeof item.text === 'string') result = item.text
      else if (item.type === 'mcp_tool_call') toolCalls++
      else if (item.type !== 'error' && item.type !== 'reasoning') otherToolCalls++
    } else if (e.type === 'turn.completed') {
      const u = (e.usage ?? {}) as Record<string, unknown>
      tokens += num(u.input_tokens) + num(u.output_tokens)
    } else if (e.type === 'turn.failed') {
      failure = `turn failed: ${String(((e.error ?? {}) as Record<string, unknown>).message ?? '').slice(0, 300)}`
    } else if (e.type === 'error') {
      failure ??= `error: ${String(e.message ?? '').slice(0, 300)}`
    }
  }
  if (failure?.startsWith('turn failed')) return { ok: false, raw: failure }
  if (result === undefined) return { ok: false, raw: failure ?? `no agent message: ${stdout.slice(0, 300)}` }
  return { ok: true, result, turns: toolCalls + 1, costUsd: 0, tokens, isError: false, toolCalls, otherToolCalls }
}
