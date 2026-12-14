import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REGISTRY, agentName, brief, findArchitect, requestId, title} from '../architect.mjs';

test('the Architect key is named after the project and fits Agent Notifications names', () => {
  assert.equal(agentName('r4code'), 'architect-r4code');
  assert.throws(() => agentName('Proyecto Con Espacios'), /no sirve como nombre de clave/);
  assert.throws(() => agentName('x'.repeat(30)), /hasta 32/);
});

test('the same project always maps to the same request id, so a rerun never creates a second Architect', () => {
  assert.equal(requestId('r4code'), requestId('r4code'));
  assert.notEqual(requestId('r4code'), requestId('twitch-predict'));
});

test('the Architect is found in a crew by its exact title, not by a loose match', () => {
  const crew = [
    {id: 'a', title: 'Resolver #12'},
    {id: 'b', title: 'Architect · twitch-predict'},
    {id: 'c', title: title('r4code')},
  ];
  assert.equal(findArchitect(crew, 'r4code').id, 'c');
  assert.equal(findArchitect(crew, 'otro'), null);
});

test('the brief names its own key, the registry thread, and the rules it must not break', () => {
  const text = brief({project: 'r4code', repos: ['ram4-dev/r4code'], captain: 'R4 Manager', ref: 'v1.4.4'});
  assert.match(text, /AN_AGENT=architect-r4code ~\/\.local\/bin\/an/);
  assert.match(text, new RegExp(`${REGISTRY.repo}#${REGISTRY.issue}`));
  assert.match(text, /agents\/architect\.md/);
  assert.match(text, /skills\/issue-worker\/diseno\.md/);
  assert.match(text, /nunca firmás/);
  assert.match(text, /R4 Manager/);
});
