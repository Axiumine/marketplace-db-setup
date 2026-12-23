// scripts/semgrep-docker.sh is shell, so v8 cannot measure it: it is named in coverage-exempt.txt.
// These run it with a stand-in `docker` first on PATH and read the command it would have started.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/semgrep-docker.sh', import.meta.url));

// `docker info` answers with SECURITY_OPTIONS; anything else prints its arguments, one per line.
const STAND_IN = `#!/bin/sh
if [ "$1" = info ]; then printf '%s\\n' "$SECURITY_OPTIONS"; exit 0; fi
printf '%s\\n' "$@"
`;

const dockerArgs = (args, env = {}) => {
	const bin = mkdtempSync(join(tmpdir(), 'semgrep-docker-'));
	try {
		writeFileSync(join(bin, 'docker'), STAND_IN, { mode: 0o755 });
		const out = execFileSync('bash', [script, ...args], {
			cwd: bin,
			encoding: 'utf8',
			env: { PATH: `${bin}:${process.env.PATH}`, ...env }
		});
		return out.trimEnd().split('\n');
	} finally {
		rmSync(bin, { recursive: true, force: true });
	}
};

const userOf = (args) => args[args.indexOf('-u') + 1];

test('semgrep-docker writes as the container root on a rootless daemon', () => {
	const args = dockerArgs(['scan'], { SECURITY_OPTIONS: '[name=seccomp,profile=builtin name=rootless]' });
	assert.equal(userOf(args), '0:0');
});

test('semgrep-docker writes as the caller on a rootful daemon', () => {
	const args = dockerArgs(['scan'], { SECURITY_OPTIONS: '[name=seccomp,profile=builtin]' });
	assert.equal(userOf(args), `${process.getuid()}:${process.getgid()}`);
});

test('semgrep-docker takes SEMGREP_DOCKER_USER over what it detects', () => {
	const args = dockerArgs(['scan'], { SECURITY_OPTIONS: '[name=rootless]', SEMGREP_DOCKER_USER: '12:34' });
	assert.equal(userOf(args), '12:34');
});

test('semgrep-docker passes its arguments to semgrep in the pinned image, without network', () => {
	const args = dockerArgs(['scan', '--config', 'semgrep/', 'a file.js'], { SECURITY_OPTIONS: '' });
	const image = args.findIndex((arg) => arg.startsWith('semgrep/semgrep:'));
	assert.match(args[image], /^semgrep\/semgrep:[\d.]+@sha256:[0-9a-f]{64}$/);
	assert.deepEqual(args.slice(image + 1), ['semgrep', 'scan', '--config', 'semgrep/', 'a file.js']);
	assert.equal(args[args.indexOf('--network') + 1], 'none');
});
