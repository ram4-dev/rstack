#!/usr/bin/env node
// Escribe la configuración del MCP de Agent Notifications en los clientes que haya en la máquina.
// Es idempotente y no pisa otros servidores MCP ni claves ajenas.
//
//   node mcp-config.mjs /ruta/a/mcp/an-mcp.mjs
//
// Claude Code: ~/.claude.json (mcpServers)
// Codex:      ~/.codex/config.toml ([mcp_servers.agent-notifications])
// OpenCode:   ~/.config/opencode/opencode.json (mcp)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const launcher = process.argv[2]
if (!launcher) {
  console.error('uso: mcp-config.mjs /ruta/a/an-mcp.mjs')
  process.exit(1)
}
const NAME = 'agent-notifications'
const home = homedir()
const changed = []

function readJson(path, fallback) {
  if (!existsSync(path)) return fallback
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    console.error(`mcp-config: ${path} no es JSON válido, lo salteo`)
    return null
  }
}

function writeJson(path, value) {
  if (value === null) return
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
}

// Claude Code
const claudePath = join(home, '.claude.json')
const claude = readJson(claudePath, {})
if (claude) {
  claude.mcpServers ??= {}
  const next = { command: 'node', args: [launcher], env: { AN_AGENT: 'claude' } }
  if (JSON.stringify(claude.mcpServers[NAME]) !== JSON.stringify(next)) {
    claude.mcpServers[NAME] = next
    writeJson(claudePath, claude)
    changed.push('claude')
  }
}

// OpenCode
const opencodePath = join(home, '.config', 'opencode', 'opencode.json')
const opencode = readJson(opencodePath, {})
if (opencode) {
  opencode.mcp ??= {}
  const next = { type: 'local', command: ['node', launcher], environment: { AN_AGENT: 'opencode' }, enabled: true }
  if (JSON.stringify(opencode.mcp[NAME]) !== JSON.stringify(next)) {
    opencode.mcp[NAME] = next
    writeJson(opencodePath, opencode)
    changed.push('opencode')
  }
}

// Codex: TOML a mano, solo el bloque propio
const codexPath = join(home, '.codex', 'config.toml')
if (existsSync(join(home, '.codex'))) {
  const current = existsSync(codexPath) ? readFileSync(codexPath, 'utf8') : ''
  const block = `[mcp_servers.${NAME}]\ncommand = "node"\nargs = ["${launcher}"]\nenv = { AN_AGENT = "codex" }\n`
  const start = current.indexOf(`[mcp_servers.${NAME}]`)
  let next
  if (start === -1) {
    next = current.trimEnd() + (current.trim() ? '\n\n' : '') + block
  } else {
    const end = current.indexOf('\n[', start + 1)
    const tail = end === -1 ? '' : current.slice(end + 1)
    next = current.slice(0, start) + block + (tail ? '\n' + tail : '')
  }
  if (next !== current) {
    mkdirSync(dirname(codexPath), { recursive: true })
    writeFileSync(codexPath, next)
    changed.push('codex')
  }
}

console.log(changed.length ? `mcp configurado en: ${changed.join(', ')}` : 'mcp ya estaba configurado')
