# Releasing Down-Play

This guide covers version bumping, pre-release verification, and automated GitHub Releases for **Down-Play**.

---

## 1. Pre-Release Verification

Before bumping or tagging a release, run the full local test and build checks:

```powershell
# Node unit tests (65 tests)
node --test tests/*.test.ts

# Frontend TypeScript check & Vite bundle
pnpm build

# Rust unit tests (44 tests) and full target compilation check
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --all-targets --manifest-path src-tauri/Cargo.toml
```

---

## 2. Bump Version & Update Changelog

Use `scripts/bump-version.mjs` via `pnpm version:bump` to update all versioned manifests in lockstep:
- `package.json`
- `src-tauri/tauri.conf.json`
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`

```powershell
# Preview changes without writing files
pnpm version:bump patch --dry-run

# Apply a patch, minor, major, or explicit semver bump
pnpm version:bump patch
# or: pnpm version:bump minor | major | 1.9.1
```

Then:
1. Update [`docs/CHANGELOG.md`](./CHANGELOG.md) with a `[X.Y.Z]` section summarizing user-facing changes.
2. Commit the version bump and changelog:

```powershell
git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock docs/CHANGELOG.md
git commit -m "chore(release): vX.Y.Z"
```

---

## 3. Triggering the Release Pipeline

Releases are built and published by [`.github/workflows/release.yml`](../.github/workflows/release.yml) on `windows-latest`.

### Automatic (Tag Push)
Push a tag matching `v*`:

```powershell
git tag vX.Y.Z
git push origin HEAD vX.Y.Z
```

### Manual (`workflow_dispatch`)
Run **Actions -> Release -> Run workflow** in GitHub and enter the optional `version_tag` input.

---

## 4. Required GitHub Actions Secrets

Configure these repository secrets for signed builds and updater publishing:
- `GITHUB_TOKEN` (automatically provided by GitHub Actions with `contents: write` permission)
- `TAURI_SIGNING_PRIVATE_KEY` — Tauri updater signing private key
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — Passphrase for the signing private key (if encrypted)

---

## 5. What the Release Workflow Does

1. Checks out the repository and sets up **pnpm** (12), **Node.js** (24), and **Rust** (`stable`).
2. Downloads the latest `yt-dlp.exe` and BtbN `ffmpeg.exe` / `ffprobe.exe` into `src-tauri/../bin/`.
3. Installs dependencies (`pnpm install --frozen-lockfile`) and runs `node --test tests/*.test.ts` and `cargo test --manifest-path src-tauri/Cargo.toml`.
4. Runs `tauri-apps/tauri-action@v0` (`pnpm build` + `tauri build`) to produce signed NSIS (`.exe`) and MSI (`.msi`) installers along with updater signatures and `latest.json` on the GitHub Release.
