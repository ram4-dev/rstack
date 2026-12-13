#!/usr/bin/env node
// Arranca el MCP de Agent Notifications sin obligar a cada sesión a exportar la URL y la clave.
//
//   node an-mcp.mjs                      # agente "claude" por defecto
//   AN_AGENT=codex node an-mcp.mjs       # busca ~/.config/agent-notifications/codex.key
//
// La clave se toma de AN_KEY si está en el entorno; si no, del archivo del agente. El bundle
// (agent-notifications.mjs) ya trae el SDK y el cliente: no hace falta clonar ni compilar nada.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const agent = process.env.AN_AGENT?.trim() || 'claude'
const file = join(homedir(), '.config', 'agent-notifications', `${agent}.key`)
const key = process.env.AN_KEY?.trim() || (existsSync(file) ? readFileSync(file, 'utf8').trim() : '')

if (!key) {
  console.error(`agent-notifications: falta la clave de "${agent}". Exportá AN_KEY o escribí ${file}.`)
  process.exit(1)
}

const child = spawn(process.execPath, [join(here, 'agent-notifications.mjs')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    AN_KEY: key,
    AN_URL: process.env.AN_URL?.trim() || 'https://agent-notifications-seven.vercel.app',
    AN_CHANNEL_POLL: process.env.AN_CHANNEL_POLL ?? 'off',
  },
})
child.on('exit', code => process.exit(code ?? 0))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
