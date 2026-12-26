import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageJsonPath = resolve(rootDir, 'package.json');
const cargoTomlPath = resolve(rootDir, 'src-tauri', 'Cargo.toml');
const cargoLockPath = resolve(rootDir, 'src-tauri', 'Cargo.lock');
const tauriConfPath = resolve(rootDir, 'src-tauri', 'tauri.conf.json');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function printUsage() {
  console.error('Usage: node scripts/bump-version.mjs <patch|minor|major|X.Y.Z> [--dry-run]');
}

function computeNextVersion(current, arg) {
  const match = SEMVER_RE.exec(current);
  if (!match) {
    throw new Error(`Invalid current version in package.json: "${current}"`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (arg === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (arg === 'minor') return `${major}.${minor + 1}.0`;
  if (arg === 'major') return `${major + 1}.0.0`;
  if (SEMVER_RE.test(arg)) return arg;

  throw new Error(`Invalid bump target: "${arg}"`);
}

function updatePackageJson(content, nextVersion) {
  let replaced = false;
  const updated = content.replace(/^(\s*"version"\s*:\s*")([^"]+)(")/m, (_, p1, _old, p3) => {
    replaced = true;
    return `${p1}${nextVersion}${p3}`;
  });
  if (!replaced) throw new Error('Could not find "version" in package.json');
  return updated;
}

function updateCargoToml(content, nextVersion) {
  const packageSectionMatch = /^\[package\][ \t]*\r?\n([\s\S]*?)(?=\r?\n\[|(?![\s\S]))/m.exec(content);
  if (!packageSectionMatch) {
    throw new Error('Could not find [package] section in src-tauri/Cargo.toml');
  }
  const sectionBody = packageSectionMatch[1];
  let replaced = false;
  const updatedBody = sectionBody.replace(/^(version\s*=\s*")([^"]+)(")/m, (_, p1, _old, p3) => {
    replaced = true;
    return `${p1}${nextVersion}${p3}`;
  });
  if (!replaced) {
    throw new Error('Could not find version under [package] in src-tauri/Cargo.toml');
  }
  const bodyStart = packageSectionMatch.index + packageSectionMatch[0].length - sectionBody.length;
  return content.slice(0, bodyStart) + updatedBody + content.slice(bodyStart + sectionBody.length);
}

function updateCargoLock(content, nextVersion) {
  let replaced = false;
  const updated = content.replace(
    /(\[\[package\]\]\r?\nname = "app"\r?\nversion = ")([^"]+)(")/,
    (_, p1, _old, p3) => {
      replaced = true;
      return `${p1}${nextVersion}${p3}`;
    }
  );
  if (!replaced) {
    throw new Error('Could not find package "app" version in src-tauri/Cargo.lock');
  }
  return updated;
}

function updateTauriConf(content, nextVersion) {
  let versionReplaced = false;
  let updated = content.replace(/^(\s*"version"\s*:\s*")([^"]+)(")/m, (_, p1, _old, p3) => {
    versionReplaced = true;
    return `${p1}${nextVersion}${p3}`;
  });
  if (!versionReplaced) {
    throw new Error('Could not find "version" in src-tauri/tauri.conf.json');
  }

  let titleReplaced = false;
  updated = updated.replace(/^(\s*"title"\s*:\s*"Down-Play v)([^"]+)(")/m, (_, p1, _old, p3) => {
    titleReplaced = true;
    return `${p1}${nextVersion}${p3}`;
  });
  if (!titleReplaced) {
    throw new Error('Could not find "title": "Down-Play v..." in src-tauri/tauri.conf.json');
  }
  return updated;
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const positional = args.filter((a) => a !== '--dry-run');

  if (args.includes('--help') || args.includes('-h') || positional.length !== 1) {
    printUsage();
    process.exit(1);
  }

  const pkgRaw = readFileSync(packageJsonPath, 'utf8');
  const pkg = JSON.parse(pkgRaw);
  const currentVersion = pkg.version;

  let nextVersion;
  try {
    nextVersion = computeNextVersion(currentVersion, positional[0]);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    printUsage();
    process.exit(1);
  }

  const cargoRaw = readFileSync(cargoTomlPath, 'utf8');
  const tauriConfRaw = readFileSync(tauriConfPath, 'utf8');

  const nextPkg = updatePackageJson(pkgRaw, nextVersion);
  const nextCargo = updateCargoToml(cargoRaw, nextVersion);
  const nextTauriConf = updateTauriConf(tauriConfRaw, nextVersion);

  const targets = [
    { label: 'package.json', path: packageJsonPath, content: nextPkg },
    { label: 'src-tauri/Cargo.toml', path: cargoTomlPath, content: nextCargo },
    { label: 'src-tauri/tauri.conf.json', path: tauriConfPath, content: nextTauriConf },
  ];

  if (existsSync(cargoLockPath)) {
    const cargoLockRaw = readFileSync(cargoLockPath, 'utf8');
    targets.push({
      label: 'src-tauri/Cargo.lock',
      path: cargoLockPath,
      content: updateCargoLock(cargoLockRaw, nextVersion),
    });
  }

  if (dryRun) {
    console.log(`[dry-run] ${currentVersion} -> ${nextVersion}`);
    for (const target of targets) {
      console.log(`[dry-run] would update ${target.label}`);
    }
    return;
  }

  for (const target of targets) {
    writeFileSync(target.path, target.content, 'utf8');
    console.log(`Updated ${target.label}: ${currentVersion} -> ${nextVersion}`);
  }
}

main();
