#!/usr/bin/env node
// El CLI `an` de Agent Notifications en la VPS, para los agentes que no hablan MCP (un thread de
// Capy, un script). Resuelve la clave igual que an-mcp.mjs:
//
//   an chat list --project r4code                      # agente "claude" por defecto
//   AN_AGENT=architect-r4code an chat read --project r4code --repo rstack/architect --issue 1
//
// La clave sale de AN_KEY o de ~/.config/agent-notifications/<agente>.key. El bundle (an-cli.mjs) ya
// trae el cliente: no hace falta clonar ni compilar nada.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const agent = process.env.AN_AGENT?.trim() || 'claude'
const file = join(homedir(), '.config', 'agent-notifications', `${agent}.key`)
const key = process.env.AN_KEY?.trim() || (existsSync(file) ? readFileSync(file, 'utf8').trim() : '')

if (!key && !process.argv.slice(2).some(arg => arg === 'help' || arg === '-h' || arg === '--help')) {
  console.error(`an: falta la clave de "${agent}". Exportá AN_KEY o escribí ${file}.`)
  process.exit(1)
}
process.env.AN_KEY = key
process.env.AN_URL = process.env.AN_URL?.trim() || 'https://agent-notifications-seven.vercel.app'
await import('./an-cli.mjs')
