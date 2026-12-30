import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const path = file => fileURLToPath(new URL(`../../../${file}`, import.meta.url));
const read = file => readFileSync(path(file), 'utf8');

test('el perfil dice qué correr, qué no y qué es de riesgo', () => {
  const section = read('docs/issue-workflow.md').split(/^## /m).find(part => part.startsWith('Perfil rstack\n')) ?? '';
  const rows = Object.fromEntries([...section.matchAll(/^\| (.+?) \| (.+) \|$/gm)].map(match => [match[1], match[2]]));
  for (const key of ['verificar', 'verificar formal', 'prohibido', 'riesgo alto', 'merge']) assert.ok(rows[key], `falta ${key}`);
  assert.match(rows['verificar formal'], /node factory\/ci\/blood\.mjs formal/);
  assert.match(rows.merge, /`\.github\/workflows\/`.*nunca un agente/);
  for (const [, file] of Object.values(rows).join(' ').matchAll(/node (?:--\S+ )*([\w/-]+\.mjs)/g)) assert.ok(existsSync(path(file)), `${file} no existe`);
});

test('el workflow no puede quedar pendiente, no tiene secretos y fija sus acciones', () => {
  const workflow = read('.github/workflows/factory.yml');
  // Con un filtro de rutas en la PR, un check obligatorio de este workflow quedaría pendiente para siempre.
  const trigger = /^ {2}pull_request:(.*(?:\n {4}.*)*)/m.exec(workflow);
  assert.ok(trigger);
  assert.doesNotMatch(trigger[1], /paths/);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal(workflow.match(/permissions:/g).length, 1);
  assert.doesNotMatch(workflow, /secrets\.|pull_request_target|: write/);
  const uses = [...workflow.matchAll(/uses: (\S+)/g)].map(match => match[1]);
  assert.ok(uses.length > 0);
  for (const action of uses) assert.match(action, /^actions\/[\w-]+@[0-9a-f]{40}$/);
  // `test` es el check obligatorio, y sale de ci.yml.
  assert.doesNotMatch(workflow, /^ {2}test:|name: test$/m);
});
