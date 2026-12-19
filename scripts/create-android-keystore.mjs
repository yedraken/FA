#!/usr/bin/env node
// One-time Android release signing setup. Creates a permanent signing key on THIS computer so every CI build
// is signed with the same key: Android then installs updates over the previous version and keeps the app's
// data. Without it, each build gets a throwaway debug key and an update means uninstalling (which deletes data).
//
//   node scripts/create-android-keystore.mjs                # create the key, print the next steps
//   node scripts/create-android-keystore.mjs --set-secrets  # also store the 4 secrets with the GitHub CLI (gh)
//
// Needs `keytool` (bundled with Android Studio / any JDK). The key is written outside the repository, to
// ~/.mqb-android-signing/, so it can't be committed by accident. Back that folder up (e.g. in a password
// manager): losing the key means one more uninstall to switch to a new key.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const setSecrets = process.argv.includes("--set-secrets");
const dir = join(homedir(), ".mqb-android-signing");
const keystore = join(dir, "mqb-release.keystore");
const alias = "mqb";

function fail(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}

function hasCommand(cmd) {
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" });
  return probe.status === 0;
}

if (!hasCommand("keytool")) {
  fail(
    "keytool was not found. Install a JDK (Android Studio includes one) and add its bin folder to PATH.\n" +
      "  Windows example: C:\\Program Files\\Android\\Android Studio\\jbr\\bin",
  );
}

mkdirSync(dir, { recursive: true });
const secretsFile = join(dir, "secrets.json");

let password;
if (existsSync(keystore)) {
  if (!existsSync(secretsFile)) fail(`${keystore} exists but ${secretsFile} is missing. Move the old keystore away to create a new one.`);
  password = JSON.parse(readFileSync(secretsFile, "utf8")).password;
  console.log(`Using the existing key in ${dir}`);
} else {
  // PKCS12 keystores use one password for the store and the key.
  password = randomBytes(24).toString("base64url");
  execFileSync(
    "keytool",
    [
      "-genkeypair",
      "-keystore", keystore,
      "-storetype", "PKCS12",
      "-alias", alias,
      "-keyalg", "RSA",
      "-keysize", "4096",
      "-validity", "10000",
      "-dname", "CN=MQB Medical Question Bank, O=MQB, C=GB",
      "-storepass:env", "MQB_KS_PASS",
      "-keypass:env", "MQB_KS_PASS",
    ],
    { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, MQB_KS_PASS: password } },
  );
  writeFileSync(secretsFile, JSON.stringify({ alias, password, created: new Date().toISOString() }, null, 2));
  try {
    chmodSync(secretsFile, 0o600);
    chmodSync(keystore, 0o600);
  } catch {
    /* Windows: permissions are per-user already */
  }
  console.log(`✔ Created a permanent signing key in ${dir}`);
}

const secrets = {
  ANDROID_KEYSTORE_BASE64: readFileSync(keystore).toString("base64"),
  ANDROID_KEYSTORE_PASSWORD: password,
  ANDROID_KEY_ALIAS: alias,
  ANDROID_KEY_PASSWORD: password,
};

if (setSecrets) {
  if (!hasCommand("gh")) fail("The GitHub CLI (gh) was not found. Install it and run `gh auth login`, or add the secrets by hand (below).");
  for (const [name, value] of Object.entries(secrets)) {
    // Values go through stdin, never the command line (which other processes can read).
    const r = spawnSync("gh", ["secret", "set", name], { input: value, stdio: ["pipe", "inherit", "inherit"] });
    if (r.status !== 0) fail(`gh could not set ${name}. Check \`gh auth status\` and that you are inside the repository folder.`);
    console.log(`✔ Set ${name}`);
  }
  console.log("\nDone. The next build on main is release-signed. Before installing it the first time:");
} else {
  console.log("\nNext: add these four repository secrets (Settings → Secrets and variables → Actions), or rerun with --set-secrets:");
  console.log(`  ANDROID_KEYSTORE_BASE64   contents of: base64 of ${keystore}`);
  console.log(`  ANDROID_KEYSTORE_PASSWORD and ANDROID_KEY_PASSWORD   the "password" in ${secretsFile}`);
  console.log(`  ANDROID_KEY_ALIAS         ${alias}`);
  console.log("\nThen, before installing the first release-signed build:");
}
console.log("  1. In the app: Library → Back up everything (or sync), because switching keys needs one last uninstall.");
console.log("  2. Uninstall the old app, install the new APK, restore the backup. Later updates install in place.");
console.log(`  3. Back up ${dir} somewhere safe (a password manager or encrypted drive).`);
