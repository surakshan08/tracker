const { execSync, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const pkgPath = path.join(__dirname, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = pkg.version || '1.1.0';
const tagName = `v${version}`;
const releaseTitle = `Tracker v${version} — ETS2 & ATS Overlay Job Tracker`;

console.log('======================================================');
console.log(`🚀 PUBLISHING RELEASE TO GITHUB: ${tagName}`);
console.log('======================================================\n');

// 1. Build binaries with electron-builder
console.log(`[1/3] 🔨 Building binaries for Windows (v${version})...`);
try {
    execSync('npx electron-builder --win', {
        cwd: __dirname,
        stdio: 'inherit',
        shell: true
    });
} catch (err) {
    console.error('❌ Build failed:', err.message);
    process.exit(1);
}

// 2. Identify output files in dist
const distDir = path.join(__dirname, 'dist');
const installerPath = path.join(distDir, `Tracker-Setup-${version}.exe`);
const portablePath = path.join(distDir, 'Tracker-Portable.exe');
const zipPath = path.join(distDir, `Tracker-${version}-win.zip`);
const latestYmlPath = path.join(distDir, 'latest.yml');
const blockmapPath = path.join(distDir, `Tracker-Setup-${version}.exe.blockmap`);

const filesToUpload = [
    installerPath,
    portablePath,
    zipPath,
    latestYmlPath,
    blockmapPath
].filter(p => fs.existsSync(p));

console.log(`\n[2/3] 📦 Files ready to upload (${filesToUpload.length}):`);
filesToUpload.forEach(f => {
    const stat = fs.statSync(f);
    const mb = (stat.size / (1024 * 1024)).toFixed(2);
    console.log(`  - ${path.basename(f)} (${mb} MB)`);
});

if (filesToUpload.length === 0) {
    console.error('❌ No distribution files found to upload in dist/.');
    process.exit(1);
}

// 3. Compose Release Notes
const releaseNotes = `## 🚛 Tracker v${version}

A major quality-of-life update bringing multi-network live servers, ETS2 & ATS 1.62+ compatibility, smart tray-only game launching, and an improved update popup.

### ✨ What's New
- **Multi-Network Live Servers**: Track live player counts, capacities, and server features across **TruckersMP**, **TrucklineMP**, and **HaulMP** right from the Servers tab with quick network and game filters.
- **Game-Only Overlay & Smart Tray Mode**: Tracker now launches quietly in the system tray and opens **once** automatically when **ETS2** or **ATS** starts (without stealing fullscreen focus), hiding back to the tray when you close the game.
- **Instant Update Popups & Clean Release Notes**: New updates now pop up automatically even when Tracker is minimized to the tray, with cleanly formatted release notes.

### 🛠️ ETS2 & ATS 1.62+ Compatibility & Fixes
- **Upgraded Native Telemetry Bridge**: Added live \`engineOn\` and \`electricOn\` states, accurate cargo damage tracking, real telemetry fuel range, game/SDK version reporting, and automatic background cleanup.
- **Accurate MPH & Metric Units**: Fixed double MPH conversion across speed limits, cruise control, compact HUD, ETA estimates, and Discord Rich Presence.
- **Reliable Game Detection**: Fixed Windows process detection for \`eurotrucks2.exe\` and \`amtrucks.exe\`, expanded ATS/ETS2 DLC city autocomplete, and resolved tray auto-updater errors.

---

### 📥 Download Options
- **Setup Installer** (\`Tracker-Setup-${version}.exe\`): Recommended — creates shortcuts and enables seamless automatic updates.
- **Standalone Portable** (\`Tracker-Portable.exe\`): Run directly on any Windows PC with no installation required.
- **ZIP Archive** (\`Tracker-${version}-win.zip\`): Portable extracted folder.

Developed by **Sukku** ([@surakshan08](https://github.com/surakshan08))
`;

const notesFile = path.join(distDir, 'release_notes.tmp.md');
fs.writeFileSync(notesFile, releaseNotes, 'utf8');

// 4. Upload to GitHub Releases via gh CLI
console.log(`\n[3/3] 🌐 Uploading release to GitHub (surakshan08/tracker -> ${tagName})...`);

// Add gh path if needed
const machinePath = process.env.Path || '';
const customEnv = {
    ...process.env,
    Path: `${machinePath};C:\\Program Files\\GitHub CLI;C:\\Users\\saksm\\AppData\\Local\\Programs\\GitHub CLI`
};

// Check if release already exists
const checkRes = spawnSync('gh', ['release', 'view', tagName], { env: customEnv, encoding: 'utf8' });

if (checkRes.status === 0) {
    console.log(`ℹ️ Release ${tagName} already exists. Uploading/updating assets...`);
    const uploadArgs = ['release', 'upload', tagName, ...filesToUpload, '--clobber'];
    const uploadRes = spawnSync('gh', uploadArgs, { env: customEnv, stdio: 'inherit' });
    if (uploadRes.status !== 0) {
        console.error('❌ Failed to upload assets to existing release.');
        process.exit(1);
    }
} else {
    console.log(`✨ Creating new release ${tagName}...`);
    const createArgs = [
        'release',
        'create',
        tagName,
        ...filesToUpload,
        '--title',
        releaseTitle,
        '--notes-file',
        notesFile
    ];
    const createRes = spawnSync('gh', createArgs, { env: customEnv, stdio: 'inherit' });
    if (createRes.status !== 0) {
        console.error('❌ Failed to create release.');
        process.exit(1);
    }
}

// Clean up notes file
try { fs.unlinkSync(notesFile); } catch {}

console.log('\n======================================================');
console.log(`🎉 RELEASE PUBLISHED SUCCESSFULLY!`);
console.log(`🔗 https://github.com/surakshan08/tracker/releases/tag/${tagName}`);
console.log('======================================================\n');
