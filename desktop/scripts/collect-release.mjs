// Used by .github/workflows/desktop.yml after "tauri build".
//
//   node collect-release.mjs <folder with the built installer> <output folder>
//
// Copies the installer to a fixed name (so one link always downloads the latest version)
// and, when the build was signed, writes latest.json: the small file installed copies of
// EA Meet read to learn that a newer version exists, where to download it, and its signature.
// Settings come from the environment: VERSION, TAG, RELEASES_REPO, SIGNED.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [bundleDir, outDir] = process.argv.slice(2);
const { VERSION: version, TAG: tag, RELEASES_REPO: repo, SIGNED: signed } = process.env;
if (!bundleDir || !outDir || !version || !tag || !repo) {
  console.error('Usage: VERSION=0.3.0 TAG=desktop-v0.3.0 RELEASES_REPO=owner/name node collect-release.mjs <bundle folder> <output folder>');
  process.exit(1);
}

// What changed, in English and French: installed copies show it with their "Update now" button.
const changes = JSON.parse(readFileSync(new URL('../../web/src/whatsNew.json', import.meta.url), 'utf8'));

const NAME = 'EA-Meet-Windows-Setup.exe';
const installers = readdirSync(bundleDir).filter((f) => f.endsWith('-setup.exe'));
const installer = installers.find((f) => f.includes(`_${version}_`)) ?? installers[0];
if (!installer) {
  console.error(`No installer found in ${bundleDir}.`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
copyFileSync(join(bundleDir, installer), join(outDir, NAME));
console.log(`${installer} -> ${join(outDir, NAME)}`);

const notes = `EA Meet ${version} for Windows.

**Install:** download \`${NAME}\` below and open it. Windows may say "Windows protected your PC": click **More info**, then **Run anyway**.

**Already have EA Meet?** It offers this update by itself; press **Update now**.

**What's new**

${changes[0].en.map((l) => `- ${l}`).join('\n')}
`;
writeFileSync(join(outDir, 'notes.md'), notes);

if (signed === 'true') {
  const sigFile = join(bundleDir, `${installer}.sig`);
  if (!existsSync(sigFile)) {
    console.error(`The build was meant to be signed, but ${sigFile} is missing.`);
    process.exit(1);
  }
  const platform = {
    signature: readFileSync(sigFile, 'utf8').trim(),
    url: `https://github.com/${repo}/releases/download/${tag}/${NAME}`,
  };
  const latest = {
    version,
    notes: JSON.stringify(changes),
    pub_date: new Date().toISOString(),
    platforms: { 'windows-x86_64': platform, 'windows-x86_64-nsis': platform },
  };
  writeFileSync(join(outDir, 'latest.json'), JSON.stringify(latest, null, 2));
  console.log(`latest.json -> ${platform.url}`);
} else {
  console.log('Not signed: no latest.json (test build).');
}
