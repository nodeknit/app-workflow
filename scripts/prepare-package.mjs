import fs from 'fs';
import path from 'path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const srcPkgPath = path.join(root, 'package.json');
const outPkgPath = path.join(distDir, 'package.json');

if (!fs.existsSync(distDir)) {
  process.exit(0);
}

const pkg = JSON.parse(fs.readFileSync(srcPkgPath, 'utf8'));
const out = {
  name: pkg.name,
  version: pkg.version,
  type: 'module',
  main: './index.js',
  types: './index.d.ts',
  appId: pkg.appId,
  appName: pkg.appName,
  appDependencies: pkg.appDependencies ?? {},
  peerDependencies: pkg.peerDependencies ?? {},
  peerDependenciesMeta: pkg.peerDependenciesMeta ?? {}
};

fs.writeFileSync(outPkgPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');

// The canvas is TSX, compiled by the *host's* Vite rather than by our tsc, so it never lands in
// dist on its own. It still has to ship: a project installing this from the registry resolves
// `@nodeknit/app-workflow/adminizer/modules/*.tsx` as its Vite entry, exactly as a project using
// the local checkout does. Without this the published package is an engine with no screens.
const adminizerSrc = path.join(root, 'adminizer');
if (fs.existsSync(adminizerSrc)) {
  fs.cpSync(adminizerSrc, path.join(distDir, 'adminizer'), { recursive: true });
}
