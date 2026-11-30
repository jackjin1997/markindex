import { describe, expect, it } from 'vitest'
import { codexArgs, parseCodexOutput } from '../../eval/lib/codex.js'

const line = (o: object) => JSON.stringify(o)
const call = (tool: string, type = 'mcp_tool_call') => line({ type: 'item.completed', item: { id: 'i', type, server: 'markindex', tool, status: 'completed' } })

describe('parseCodexOutput', () => {
  it('takes the last agent message, counts MCP tool calls and sums the tokens', () => {
    const out = [
      line({ type: 'thread.started', thread_id: 't' }),
      line({ type: 'item.completed', item: { id: 'e', type: 'error', message: 'Skill descriptions were shortened' } }),
      line({ type: 'item.completed', item: { id: 'm0', type: 'agent_message', text: 'Looking it up.' } }),
      line({ type: 'item.started', item: { id: 'c1', type: 'mcp_tool_call', server: 'markindex', tool: 'search_documents', status: 'in_progress' } }),
      call('search_documents'),
      call('get_node_content'),
      line({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: '{"answer":"1577","evidence":[]}' } }),
      line({ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 50, reasoning_output_tokens: 10 } }),
    ].join('\n')
    expect(parseCodexOutput(out)).toEqual({
      ok: true,
      result: '{"answer":"1577","evidence":[]}',
      turns: 3,
      costUsd: 0,
      tokens: 1050,
      isError: false,
      toolCalls: 2,
      otherToolCalls: 0,
    })
  })

  it('counts tool calls that are not MCP calls separately', () => {
    const out = [call('search_documents'), call('ls', 'command_execution'), line({ type: 'item.completed', item: { type: 'agent_message', text: 'x' } }), line({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })].join('\n')
    const r = parseCodexOutput(out)
    expect(r.ok && r.toolCalls).toBe(1)
    expect(r.ok && r.otherToolCalls).toBe(1)
  })

  it('reports a failed turn or a run without an answer as not ok', () => {
    expect(parseCodexOutput(line({ type: 'turn.failed', error: { message: 'model_not_found' } }))).toEqual({ ok: false, raw: 'turn failed: model_not_found' })
    expect(parseCodexOutput('not json at all')).toEqual({ ok: false, raw: 'no agent message: not json at all' })
    expect(parseCodexOutput(line({ type: 'error', message: 'stream disconnected' }))).toEqual({ ok: false, raw: 'error: stream disconnected' })
  })
})

describe('codexArgs', () => {
  it('runs one non-interactive session with only the given MCP server and no shell', () => {
    const args = codexArgs({ prompt: 'Q', model: 'gpt-x', effort: 'medium', server: { name: 'markindex', command: '/usr/bin/node', args: ['cli.js', 'mcp', '/lib with space'] } })
    expect(args[0]).toBe('exec')
    expect(args).toContain('--ignore-user-config')
    expect(args).toContain('--json')
    expect(args.join(' ')).toContain('--disable shell_tool')
    expect(args.join(' ')).toContain('--sandbox read-only')
    expect(args).toContain('mcp_servers.markindex.command="/usr/bin/node"')
    expect(args).toContain('mcp_servers.markindex.args=["cli.js","mcp","/lib with space"]')
    expect(args).toContain('model_reasoning_effort="medium"')
    expect(args.slice(-3)).toEqual(['-m', 'gpt-x', 'Q'])
  })
})
