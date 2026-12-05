// Runs the Firestore rules tests (scripts/firestore_rules_test.mjs) on the local emulator. No live project is touched.
// The emulator needs Java 21+. Set JAVA_HOME (or RULES_JAVA_HOME) to a JDK 21; otherwise this machine's JDK 21 is
// used if present, so `npm run test:rules` works without manual setup.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const candidates = [process.env.RULES_JAVA_HOME, process.env.JAVA_HOME, path.join(os.homedir(), '.jdks', 'jdk-21.0.12.1+1')];
const javaHome = candidates.find(dir => {
  if (!dir) return false;
  const release = path.join(dir, 'release');
  return fs.existsSync(release) && /JAVA_VERSION="(2[1-9]|[3-9]\d)/.test(fs.readFileSync(release, 'utf8'));
});
const env = { ...process.env };
if (javaHome) {
  env.JAVA_HOME = javaHome;
  env.PATH = `${path.join(javaHome, 'bin')}${path.delimiter}${env.PATH ?? env.Path ?? ''}`;
  delete env.Path;   // Windows: keep a single PATH variable so the JDK's bin wins
} else {
  console.warn('No JDK 21 found: set JAVA_HOME or RULES_JAVA_HOME to a JDK 21 install.');
}

// --experimental-strip-types lets the test import small dependency-free .ts helpers from src/ (e.g. room codes).
const test = 'node --experimental-strip-types --no-warnings scripts/firestore_rules_test.mjs';
const result = spawnSync('npx', ['--yes', 'firebase-tools@15.37.0', 'emulators:exec', '--project', 'rps-rules-test', '--only', 'firestore', `"${test}"`],
  { stdio: 'inherit', shell: true, env });
process.exit(result.status ?? 1);
