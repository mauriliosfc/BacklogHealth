#!/usr/bin/env node
// Uso: node scripts/release.js <versao> [--notes <arquivo.md>] [--github] [--skip-git]
//
// Publica uma versão no Azure Blob Storage (de onde o app se atualiza — electron/updater.js):
//   1. Atualiza a versão em package.json e README.md
//   2. git commit + tag + push                       (--skip-git pula)
//   3. Build do Electron com FEEDBACK_TOKEN e o SAS de leitura (cifrado) injetados
//   4. Envia os dois EXEs para v<versao>/ e, por último, o latest.json
//   5. --github: também cria a release no GitHub pelo gh (versão de transição / repo público)
//
// Variáveis de ambiente:
//   UPDATE_SAS        obrigatória — SAS só de leitura do contêiner (vai cifrado no EXE)
//   UPDATE_WRITE_SAS  opcional   — SAS de escrita (sp=rcw) para o upload pela API REST; sem ela usa `az --auth-mode login`
//   UPDATE_ACCOUNT    padrão backloghealthsystem
//   UPDATE_CONTAINER  padrão builds
//   FEEDBACK_TOKEN    opcional   — sem ele o feedback fica desabilitado nesta build
//
// Nenhum segredo é gravado no repositório: utils/feedbackCfg.js e utils/updateCfg.js voltam ao
// template no fim do build, mesmo se ele falhar.

const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const https  = require('https');
const { execSync, spawnSync } = require('child_process');
const { encryptSecret } = require('../utils/updateSecret');

const ROOT  = path.join(__dirname, '..');
const OWNER = 'mauriliosfc';
const REPO  = 'BacklogHealth';
const DIST  = path.join(ROOT, 'dist', 'electron');

const FEEDBACK_TEMPLATE = "// Gerado pelo scripts/release.js — não editar manualmente\n// Token injetado em build time via FEEDBACK_TOKEN; vazio em desenvolvimento\nmodule.exports = { token: '', repo: 'mauriliosfc/BacklogHealth' };\n";
const UPDATE_TEMPLATE   = "// Gerado pelo scripts/release.js — não editar manualmente\n// baseUrl e SAS de leitura (cifrado) injetados em build time via UPDATE_BASE_URL / UPDATE_SAS; vazio em desenvolvimento\nmodule.exports = { baseUrl: '', sas: '' };\n";

// ── Funções puras (testadas em tests/unit/scripts/release.test.js) ───────────

function parseArgs(argv) {
  const out = { version: '', notesFile: '', github: false, skipGit: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--github') out.github = true;
    else if (a === '--skip-git') out.skipGit = true;
    else if (a === '--notes') out.notesFile = argv[++i] || '';
    else if (!out.version) out.version = a;
  }
  return out;
}

function isValidVersion(v) { return /^\d+\.\d+\.\d+$/.test(v || ''); }

function baseUrlFor(account, container) {
  return `https://${account}.blob.core.windows.net/${container}`;
}

function blobPath(version, fileName) { return `v${version}/${fileName}`; }

function exeNames(version) {
  return { setup: `Backlog Health Setup ${version}.exe`, portable: `Backlog Health ${version}.exe` };
}

function buildManifest({ version, notes = '', publishedAt, setup, portable }) {
  return {
    version,
    publishedAt: publishedAt || new Date().toISOString(),
    notes: String(notes).slice(0, 2000),
    setup,
    ...(portable ? { portable } : {}),
  };
}

// Ordem dos uploads: EXEs primeiro, latest.json por último (o app só vê a versão nova quando os
// arquivos já estão lá)
function uploadPlan(version, distDir, manifestFile) {
  const n = exeNames(version);
  return [
    { name: blobPath(version, n.setup),    file: path.join(distDir, n.setup),    contentType: 'application/vnd.microsoft.portable-executable' },
    { name: blobPath(version, n.portable), file: path.join(distDir, n.portable), contentType: 'application/vnd.microsoft.portable-executable' },
    { name: 'latest.json', file: manifestFile, contentType: 'application/json', cacheControl: 'no-cache' },
  ];
}

function azUploadArgs({ account, container, name, file, contentType, cacheControl, writeSas }) {
  const args = ['storage', 'blob', 'upload', '--account-name', account, '--container-name', container,
    '--name', name, '--file', file, '--overwrite', '--only-show-errors'];
  if (contentType)  args.push('--content-type', contentType);
  if (cacheControl) args.push('--content-cache-control', cacheControl);
  if (writeSas) args.push('--sas-token', writeSas); else args.push('--auth-mode', 'login');
  return args;
}

// Put Blob (REST) com o SAS de escrita: um PUT por arquivo (até 5000 MiB com x-ms-version recente)
function putBlobRequest({ baseUrl, name, writeSas, contentType, cacheControl, size }) {
  const url = new URL(`${baseUrl}/${name.split('/').map(encodeURIComponent).join('/')}?${writeSas}`);
  const headers = {
    'x-ms-blob-type': 'BlockBlob',
    'x-ms-version': '2021-08-06',
    'Content-Length': size,
    'Content-Type': contentType || 'application/octet-stream',
  };
  if (cacheControl) headers['x-ms-blob-cache-control'] = cacheControl;
  return { url, options: { method: 'PUT', headers } };
}

function putBlob({ baseUrl, name, file, writeSas, contentType, cacheControl }, { httpsImpl = https, fsImpl = fs } = {}) {
  const size = fsImpl.statSync(file).size;
  const { url, options } = putBlobRequest({ baseUrl, name, writeSas, contentType, cacheControl, size });
  return new Promise((resolve, reject) => {
    const req = httpsImpl.request(url, options, res => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => (res.statusCode === 201
        ? resolve()
        : reject(new Error(`HTTP ${res.statusCode} ao enviar ${name}: ${body.slice(0, 200)}`))));
    });
    req.on('error', reject);
    fsImpl.createReadStream(file).pipe(req);
  });
}

function updateReadme(readme, version, { github = false } = {}) {
  let r = readme.replace(/\*\*Versão atual: v[\d.]+\*\*/, `**Versão atual: v${version}**`);
  if (github) {
    r = r
      .replace(/\[Backlog Health Setup [\d.]+\.exe\]\([^)]+\)/,
        `[Backlog Health Setup ${version}.exe](https://github.com/${OWNER}/${REPO}/releases/download/v${version}/Backlog.Health.Setup.${version}.exe)`)
      .replace(/\[Backlog Health [\d.]+\.exe\]\([^)]+\)/,
        `[Backlog Health ${version}.exe](https://github.com/${OWNER}/${REPO}/releases/download/v${version}/Backlog.Health.${version}.exe)`);
  }
  return r;
}

function feedbackCfgSource(token) {
  return `// Gerado pelo scripts/release.js — não editar manualmente\nmodule.exports = { token: ${JSON.stringify(token)}, repo: 'mauriliosfc/BacklogHealth' };\n`;
}

function updateCfgSource(baseUrl, encryptedSas) {
  return `// Gerado pelo scripts/release.js — não editar manualmente\nmodule.exports = { baseUrl: ${JSON.stringify(baseUrl)}, sas: ${JSON.stringify(encryptedSas)} };\n`;
}

// Escreve as configs do build, roda fn e sempre volta os templates (mesmo com erro)
function withBuildConfigs(root, { feedbackToken, baseUrl, sas }, fn, { fsImpl = fs, encrypt = encryptSecret } = {}) {
  const fb = path.join(root, 'utils', 'feedbackCfg.js');
  const up = path.join(root, 'utils', 'updateCfg.js');
  try {
    if (feedbackToken) fsImpl.writeFileSync(fb, feedbackCfgSource(feedbackToken));
    fsImpl.writeFileSync(up, updateCfgSource(baseUrl, encrypt(sas)));
    return fn();
  } finally {
    fsImpl.writeFileSync(fb, FEEDBACK_TEMPLATE);
    fsImpl.writeFileSync(up, UPDATE_TEMPLATE);
  }
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// ── Execução ──────────────────────────────────────────────────────────────────

function run(cmd) {
  console.log(`> ${cmd}`);
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
}

function azCmd() {
  const full = 'C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2\\wbin\\az.cmd';
  return fs.existsSync(full) ? `"${full}"` : 'az';
}

function ghCmd() {
  const full = 'C:\\Program Files\\GitHub CLI\\gh.exe';
  return fs.existsSync(full) ? `"${full}"` : 'gh';
}

function quote(a) { return /[\s"&|<>^]/.test(a) ? `"${String(a).replace(/"/g, '\\"')}"` : a; }

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!isValidVersion(opts.version)) {
    console.error('Uso: node scripts/release.js <versao> [--notes <arquivo.md>] [--github] [--skip-git]');
    process.exit(1);
  }
  const sas = (process.env.UPDATE_SAS || '').replace(/^\?/, '');
  if (!sas) {
    console.error('Erro: UPDATE_SAS não definida (SAS só de leitura do contêiner de builds).');
    process.exit(1);
  }
  const version   = opts.version;
  const account   = process.env.UPDATE_ACCOUNT   || 'backloghealthsystem';
  const container = process.env.UPDATE_CONTAINER || 'builds';
  const baseUrl   = baseUrlFor(account, container);
  const writeSas  = (process.env.UPDATE_WRITE_SAS || '').replace(/^\?/, '');
  const notes     = opts.notesFile ? fs.readFileSync(path.resolve(opts.notesFile), 'utf8') : `Versão ${version}`;

  console.log(`\n[1/5] Versão ${version}`);
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.version = version;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  const readmePath = path.join(ROOT, 'README.md');
  fs.writeFileSync(readmePath, updateReadme(fs.readFileSync(readmePath, 'utf8'), version, { github: opts.github }));

  if (!opts.skipGit) {
    console.log(`\n[2/5] Commit, tag v${version} e push`);
    run('git add package.json README.md');
    run(`git commit -m "chore: bump version to ${version}"`);
    run(`git tag v${version}`);
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: ROOT }).toString().trim();
    run(`git push origin ${branch}`);
    run(`git push origin v${version}`);
  }

  console.log('\n[3/5] Build Electron');
  if (!process.env.FEEDBACK_TOKEN) console.warn('    Aviso: FEEDBACK_TOKEN não definido — feedback desabilitado nesta build');
  withBuildConfigs(ROOT, { feedbackToken: process.env.FEEDBACK_TOKEN || '', baseUrl, sas }, () => run('npm run electron:build'));
  console.log('    utils/feedbackCfg.js e utils/updateCfg.js resetados (nenhum segredo no disco)');

  console.log('\n[4/5] Azure Blob Storage');
  const n = exeNames(version);
  const fileInfo = name => {
    const file = path.join(DIST, name);
    if (!fs.existsSync(file)) throw new Error(`EXE não encontrado: ${file}`);
    return { path: blobPath(version, name), sha256: sha256File(file), size: fs.statSync(file).size };
  };
  const manifest = buildManifest({ version, notes, setup: fileInfo(n.setup), portable: fileInfo(n.portable) });
  const manifestFile = path.join(DIST, 'latest.json');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  for (const u of uploadPlan(version, DIST, manifestFile)) {
    console.log(`    enviando ${u.name}`);
    if (writeSas) {
      // REST direto: o SAS não passa pelo cmd.exe (& e % quebrariam o comando)
      await putBlob({ baseUrl, writeSas, ...u });
    } else {
      const args = azUploadArgs({ account, container, ...u });
      const r = spawnSync(azCmd(), args.map(quote), { cwd: ROOT, stdio: 'inherit', shell: true });
      if (r.status !== 0) throw new Error(`Falha no upload de ${u.name}`);
    }
  }

  if (opts.github) {
    console.log('\n[5/5] GitHub Release (gh)');
    const env = { ...process.env };
    delete env.GITHUB_TOKEN; delete env.GH_TOKEN;   // o gh usa o login salvo (ver memória do projeto)
    const notesFile = opts.notesFile ? path.resolve(opts.notesFile) : manifestFile;
    const files = [n.setup, n.portable].map(x => `"${path.join(DIST, x)}"`).join(' ');
    execSync(`${ghCmd()} release create v${version} ${files} --repo ${OWNER}/${REPO} --title v${version} --notes-file "${notesFile}" --verify-tag`,
      { cwd: ROOT, stdio: 'inherit', env });
  } else {
    console.log('\n[5/5] GitHub Release: pulado (use --github para publicar também lá)');
  }

  const { buildUrl } = require('../electron/updater');
  console.log(`\nVersão ${version} publicada.`);
  console.log('Link de download do instalador (para enviar a quem ainda não tem o app):');
  console.log('  ' + buildUrl(baseUrl, manifest.setup.path, sas) + '\n');
}

if (require.main === module) {
  main().catch(e => { console.error('\nErro:', e.message); process.exit(1); });
}

module.exports = {
  parseArgs, isValidVersion, baseUrlFor, blobPath, exeNames, buildManifest, uploadPlan, azUploadArgs,
  putBlobRequest, putBlob, updateReadme, feedbackCfgSource, updateCfgSource, withBuildConfigs, FEEDBACK_TEMPLATE, UPDATE_TEMPLATE,
};
