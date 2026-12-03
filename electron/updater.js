/**
 * updater.js — checa se há versão nova e baixa o installer.
 *
 * Fonte principal: Azure Blob Storage (contêiner de builds), lido com um SAS só de leitura que vem
 * cifrado em utils/updateCfg.js (injetado no build pelo scripts/release.js). O contêiner tem:
 *   latest.json                         { version, notes, setup: { path, sha256, size }, portable }
 *   v<versão>/Backlog Health Setup <versão>.exe
 * Sem configuração (dev, ou build antigo) cai no GitHub Releases, como antes.
 * Usa apenas módulos nativos do Node.js (https, fs, os, path, crypto).
 */
const https        = require('https');
const fs           = require('fs');
const os           = require('os');
const path         = require('path');
const crypto       = require('crypto');
const { spawn }    = require('child_process');
const { decryptSecret } = require('../utils/updateSecret');

const OWNER = 'mauriliosfc';
const REPO  = 'BacklogHealth';
const GITHUB_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const MANIFEST   = 'latest.json';

// ── Configuração do Azure (vazia em dev) ──────────────────────────────────────
function loadUpdateCfg() {
  try {
    const raw = require('../utils/updateCfg');
    const baseUrl = String(raw.baseUrl || '').replace(/\/+$/, '');
    const sas     = decryptSecret(raw.sas).replace(/^\?/, '');
    return baseUrl && sas ? { baseUrl, sas } : null;
  } catch (_) {
    return null;
  }
}

// ── Comparação semver simples (sem bibliotecas) ───────────────────────────────
function _semver(tag) {
  return (tag || '').replace(/^v/, '').split('.').map(Number);
}

function isNewer(remote, local) {
  const [rMaj, rMin, rPat] = _semver(remote);
  const [lMaj, lMin, lPat] = _semver(local);
  if (rMaj !== lMaj) return rMaj > lMaj;
  if (rMin !== lMin) return rMin > lMin;
  return rPat > lPat;
}

// URL de um blob do contêiner com o SAS (cada segmento do caminho codificado: nomes têm espaço)
function buildUrl(baseUrl, blobPath, sas) {
  const p = String(blobPath || '').split('/').map(encodeURIComponent).join('/');
  return `${baseUrl}/${p}${sas ? '?' + sas : ''}`;
}

// Valida o latest.json; retorna null se faltar algo essencial
function parseManifest(body) {
  let m;
  try { m = typeof body === 'string' ? JSON.parse(body.replace(/^﻿/, '')) : body; } catch (_) { return null; }
  if (!m || !/^\d+\.\d+\.\d+$/.test(String(m.version || '').replace(/^v/, ''))) return null;
  if (!m.setup || !m.setup.path || !/^[a-f0-9]{64}$/i.test(m.setup.sha256 || '')) return null;
  return m;
}

// ── Requisição HTTPS com timeout ──────────────────────────────────────────────
function _get(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'BacklogHealth-Updater' }, ...opts }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(_get(res.headers.location, opts));
      }
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data, headers: res.headers }));
    });
    req.setTimeout(8000, () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
  });
}

async function _checkAzure(currentVersion, cfg, get) {
  const { status, body } = await get(buildUrl(cfg.baseUrl, MANIFEST, cfg.sas));
  if (status !== 200) return null;
  const m = parseManifest(body);
  if (!m) return null;
  const version = 'v' + String(m.version).replace(/^v/, '');
  if (!isNewer(version, currentVersion)) return null;
  return {
    version,
    installerUrl:  buildUrl(cfg.baseUrl, m.setup.path, cfg.sas),
    installerName: path.posix.basename(m.setup.path),
    sha256:        m.setup.sha256.toLowerCase(),
    releaseUrl:    null,
    notes:         String(m.notes || '').slice(0, 300),
  };
}

async function _checkGithub(currentVersion, get) {
  const { status, body } = await get(GITHUB_API);
  if (status !== 200) return null;
  const release = JSON.parse(body);
  const tag     = release.tag_name || '';
  if (!isNewer(tag, currentVersion)) return null;
  // Seleciona o asset do installer NSIS (*Setup*.exe)
  const asset = (release.assets || []).find(a => /setup/i.test(a.name) && a.name.endsWith('.exe'));
  if (!asset) return null;
  return {
    version:       tag,
    installerUrl:  asset.browser_download_url,
    installerName: asset.name,
    sha256:        null,
    releaseUrl:    release.html_url,
    notes:         (release.body || '').slice(0, 300),
  };
}

// ── Checar se há atualização disponível ──────────────────────────────────────
async function checkForUpdates(currentVersion, { cfg = loadUpdateCfg(), get = _get } = {}) {
  try {
    return cfg ? await _checkAzure(currentVersion, cfg, get) : await _checkGithub(currentVersion, get);
  } catch (_) {
    return null; // silencioso — offline, SAS vencido, servidor fora do ar
  }
}

// ── Baixar o installer com progresso e conferência do SHA-256 ────────────────
// opts.fileName: nome local (a URL do Azure tem o SAS na query); opts.sha256: hash esperado
function downloadUpdate(url, onProgress, { fileName, sha256, dir = os.tmpdir(), httpsImpl = https } = {}) {
  return new Promise((resolve, reject) => {
    const name = fileName || decodeURIComponent(path.posix.basename(new URL(url).pathname));
    const dest = path.join(dir, name);

    function doDownload(targetUrl) {
      httpsImpl.get(targetUrl, { headers: { 'User-Agent': 'BacklogHealth-Updater' } }, res => {
        // Segue redirect (GitHub usa CDN)
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return doDownload(res.headers.location);
        }
        if (res.statusCode !== 200) {
          res.resume?.();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }

        const total = parseInt(res.headers['content-length'] || '0', 10);
        let received = 0;
        const hash = crypto.createHash('sha256');
        const out = fs.createWriteStream(dest);

        res.on('data', chunk => {
          received += chunk.length;
          hash.update(chunk);
          if (total > 0 && onProgress) onProgress(Math.round(received / total * 100));
        });
        res.pipe(out);
        out.on('finish', () => {
          const got = hash.digest('hex');
          if (sha256 && got !== String(sha256).toLowerCase()) {
            fs.unlink(dest, () => {});
            return reject(new Error('Arquivo baixado não confere (SHA-256)'));
          }
          resolve(dest);
        });
        out.on('error', reject);
        res.on('error', reject);
      }).on('error', reject);
    }

    doDownload(url);
  });
}

// ── Lançar o installer e fechar o app ────────────────────────────────────────
// /S = silent mode: reinstala sem wizard, sempre recria atalhos Start Menu e Desktop
// --force-run = o installer do electron-builder abre o app no fim da instalação silenciosa
// (sem ele, o instalador assistido só abre o app pela página final do wizard, que o /S pula)
const INSTALLER_ARGS = ['/S', '--force-run'];

function launchAndQuit(installerPath) {
  spawn(installerPath, INSTALLER_ARGS, { detached: true, stdio: 'ignore' }).unref();
}

module.exports = {
  checkForUpdates, downloadUpdate, launchAndQuit, isNewer, INSTALLER_ARGS,
  loadUpdateCfg, buildUrl, parseManifest,
};
