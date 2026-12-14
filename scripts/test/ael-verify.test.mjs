import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verify} from '../ael-verify.mjs';
import {ALLOWED, DIR, RECEIPT, SIGNATURE, signReceipt} from '../../hooks/spec-sign.mjs';

function key(dir, name) {
  const path = join(dir, `${name}_key`);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', path]);
  const pub = execFileSync('ssh-keygen', ['-y', '-f', path], {encoding: 'utf8'}).trim();
  return {path, line: `${name} ${pub.split(' ').slice(0, 2).join(' ')}\n`};
}

function repo(trusted) {
  const dir = mkdtempSync(join(tmpdir(), 'rstack-verify-'));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('remote', 'add', 'origin', 'https://github.com/o/repo.git');
  mkdirSync(join(dir, '.ael'), {recursive: true});
  writeFileSync(join(dir, '.ael/system.k'), 'ael.Component("ledger") {}\n');
  mkdirSync(join(dir, DIR), {recursive: true});
  writeFileSync(join(dir, ALLOWED), trusted.line);
  return {dir, git};
}

const commit = (git, message) => {
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD').trim();
};

test('with the signers from the base, a signed spec change verifies', () => {
  const trusted = key(mkdtempSync(join(tmpdir(), 'keys-')), 'rama');
  const {dir, git} = repo(trusted);
  const base = commit(git, 'base');
  writeFileSync(join(dir, '.ael/system.k'), 'ael.Component("ledger") {}\nael.Component("rewards") {}\n');
  signReceipt({repoDir: dir, key: trusted.path, principal: 'rama'});
  commit(git, 'cambio');
  const result = verify(dir, base);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.trustedFrom, 'base');
});

test('adding your own key to allowed_signers in the same PR does not let you sign', () => {
  const trusted = key(mkdtempSync(join(tmpdir(), 'keys-')), 'rama');
  const attacker = key(mkdtempSync(join(tmpdir(), 'keys-')), 'intruso');
  const {dir, git} = repo(trusted);
  const base = commit(git, 'base');
  writeFileSync(join(dir, ALLOWED), trusted.line + attacker.line);
  writeFileSync(join(dir, '.ael/system.k'), 'ael.Component("ledger") {}\nael.Component("rewards") {}\n');
  signReceipt({repoDir: dir, key: attacker.path, principal: 'intruso'});
  commit(git, 'ataque');
  const result = verify(dir, base);
  assert.equal(result.ok, false);
  assert.match(result.reason, /que ya estuviera en/);
});

test('adding a key to allowed_signers without changing the spec is refused', () => {
  const trusted = key(mkdtempSync(join(tmpdir(), 'keys-')), 'rama');
  const other = key(mkdtempSync(join(tmpdir(), 'keys-')), 'otra');
  const {dir, git} = repo(trusted);
  signReceipt({repoDir: dir, key: trusted.path, principal: 'rama'});
  const base = commit(git, 'base');
  writeFileSync(join(dir, ALLOWED), trusted.line + other.line);
  commit(git, 'clave nueva sin tocar el spec');
  const result = verify(dir, base);
  assert.equal(result.ok, false);
  assert.match(result.reason, /sin cambiar \.ael\//);
});

test('rotating the list is allowed when a base signer signs a spec change', () => {
  const trusted = key(mkdtempSync(join(tmpdir(), 'keys-')), 'rama');
  const next = key(mkdtempSync(join(tmpdir(), 'keys-')), 'rama-nueva');
  const {dir, git} = repo(trusted);
  const base = commit(git, 'base');
  writeFileSync(join(dir, ALLOWED), trusted.line + next.line);
  writeFileSync(join(dir, '.ael/system.k'), 'ael.Component("ledger") {}\nael.Component("rewards") {}\n');
  signReceipt({repoDir: dir, key: trusted.path, principal: 'rama'});
  commit(git, 'rotación');
  const result = verify(dir, base);
  assert.equal(result.ok, true, result.reason);
});

test('without a base list, such as the PR that adopts .ael/, the PR list is used', () => {
  const trusted = key(mkdtempSync(join(tmpdir(), 'keys-')), 'rama');
  const {dir, git} = repo(trusted);
  rmSync(join(dir, '.ael'), {recursive: true});
  rmSync(join(dir, DIR), {recursive: true});
  writeFileSync(join(dir, 'README.md'), 'sin spec todavía\n');
  const base = commit(git, 'sin spec todavía');
  mkdirSync(join(dir, '.ael'), {recursive: true});
  mkdirSync(join(dir, DIR), {recursive: true});
  writeFileSync(join(dir, ALLOWED), trusted.line);
  writeFileSync(join(dir, '.ael/system.k'), 'ael.Component("ledger") {}\n');
  signReceipt({repoDir: dir, key: trusted.path, principal: 'rama'});
  commit(git, 'adopción');
  const result = verify(dir, base);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.trustedFrom, 'PR');
  assert.ok(readFileSync(join(dir, RECEIPT), 'utf8').includes('rama'));
  assert.ok(readFileSync(join(dir, SIGNATURE), 'utf8'));
});
