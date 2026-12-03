jest.mock('child_process', () => ({ spawn: jest.fn() }));

const { spawn } = require('child_process');
const { launchAndQuit, isNewer, INSTALLER_ARGS } = require('../../../electron/updater');

describe('launchAndQuit', () => {
  let unref;
  beforeEach(() => {
    unref = jest.fn();
    spawn.mockReturnValue({ unref });
  });

  test('roda o installer em modo silencioso e pede para abrir o app ao terminar', () => {
    launchAndQuit('C:\\tmp\\Backlog.Health.Setup.1.6.0.exe');
    expect(spawn).toHaveBeenCalledWith(
      'C:\\tmp\\Backlog.Health.Setup.1.6.0.exe',
      ['/S', '--force-run'],
      { detached: true, stdio: 'ignore' },
    );
    expect(unref).toHaveBeenCalled();
  });

  test('argumentos exportados incluem /S e --force-run', () => {
    expect(INSTALLER_ARGS).toEqual(['/S', '--force-run']);
  });
});

describe('isNewer', () => {
  test('compara major, minor e patch', () => {
    expect(isNewer('v1.6.0', '1.5.1')).toBe(true);
    expect(isNewer('v2.0.0', '1.9.9')).toBe(true);
    expect(isNewer('1.5.2', '1.5.1')).toBe(true);
    expect(isNewer('v1.5.1', '1.5.1')).toBe(false);
    expect(isNewer('v1.4.9', '1.5.0')).toBe(false);
  });
});

// ── Fonte Azure Blob Storage ──────────────────────────────────────────────────

const { EventEmitter } = require('events');
const { PassThrough }  = require('stream');
const crypto = require('crypto');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const { checkForUpdates, downloadUpdate, buildUrl, parseManifest, loadUpdateCfg } = require('../../../electron/updater');

const CFG  = { baseUrl: 'https://conta.blob.core.windows.net/builds', sas: 'sp=r&sig=x%2By' };
const HASH = 'a'.repeat(64);
const manifest = (o = {}) => JSON.stringify({ version: '1.8.0', notes: 'n', setup: { path: 'v1.8.0/Backlog Health Setup 1.8.0.exe', sha256: HASH, size: 10 }, ...o });

describe('buildUrl / parseManifest / loadUpdateCfg', () => {
  test('codifica cada segmento do caminho e anexa o SAS', () => {
    expect(buildUrl(CFG.baseUrl, 'v1.8.0/Backlog Health Setup 1.8.0.exe', CFG.sas))
      .toBe('https://conta.blob.core.windows.net/builds/v1.8.0/Backlog%20Health%20Setup%201.8.0.exe?sp=r&sig=x%2By');
  });

  test('manifesto válido, com BOM, e inválidos', () => {
    expect(parseManifest(manifest()).version).toBe('1.8.0');
    expect(parseManifest('﻿' + manifest())).not.toBeNull();
    expect(parseManifest('não é json')).toBeNull();
    expect(parseManifest(manifest({ version: 'x' }))).toBeNull();
    expect(parseManifest(manifest({ setup: { path: 'a.exe', sha256: 'curto' } }))).toBeNull();
  });

  test('build de dev (template vazio) não tem configuração do Azure', () => {
    expect(loadUpdateCfg()).toBeNull();
  });
});

describe('checkForUpdates — Azure', () => {
  test('versão nova: URL com SAS, nome local, hash e sem URL de release', async () => {
    const get = jest.fn().mockResolvedValue({ status: 200, body: manifest() });
    const info = await checkForUpdates('1.7.1', { cfg: CFG, get });
    expect(get).toHaveBeenCalledWith('https://conta.blob.core.windows.net/builds/latest.json?sp=r&sig=x%2By');
    expect(info).toMatchObject({
      version: 'v1.8.0',
      installerName: 'Backlog Health Setup 1.8.0.exe',
      sha256: HASH,
      releaseUrl: null,
    });
    expect(info.installerUrl).toContain('/v1.8.0/Backlog%20Health%20Setup%201.8.0.exe?sp=r');
  });

  test('mesma versão, 404, manifesto ruim ou erro de rede → null (silencioso)', async () => {
    expect(await checkForUpdates('1.8.0', { cfg: CFG, get: async () => ({ status: 200, body: manifest() }) })).toBeNull();
    expect(await checkForUpdates('1.0.0', { cfg: CFG, get: async () => ({ status: 404, body: '' }) })).toBeNull();
    expect(await checkForUpdates('1.0.0', { cfg: CFG, get: async () => ({ status: 200, body: '{}' }) })).toBeNull();
    expect(await checkForUpdates('1.0.0', { cfg: CFG, get: async () => { throw new Error('offline'); } })).toBeNull();
  });

  test('sem configuração do Azure usa o GitHub Releases', async () => {
    const get = jest.fn().mockResolvedValue({ status: 200, body: JSON.stringify({
      tag_name: 'v1.8.0', html_url: 'h', body: 'b',
      assets: [{ name: 'Backlog.Health.Setup.1.8.0.exe', browser_download_url: 'https://github/x.exe' }],
    }) });
    const info = await checkForUpdates('1.7.0', { cfg: null, get });
    expect(get.mock.calls[0][0]).toContain('api.github.com');
    expect(info).toMatchObject({ version: 'v1.8.0', installerUrl: 'https://github/x.exe', sha256: null });
  });
});

describe('downloadUpdate — conferência do SHA-256', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-upd-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  function fakeHttps(content, status = 200) {
    return {
      get: (_url, _opts, cb) => {
        const res = new PassThrough();
        res.statusCode = status;
        res.headers = { 'content-length': String(content.length) };
        process.nextTick(() => { cb(res); res.end(content); });
        return new EventEmitter();
      },
    };
  }
  const data = Buffer.from('conteudo do instalador');
  const good = crypto.createHash('sha256').update(data).digest('hex');

  test('hash certo: salva com o nome informado (sem a query do SAS) e reporta progresso', async () => {
    const progress = jest.fn();
    const dest = await downloadUpdate(`${CFG.baseUrl}/v1/x.exe?${CFG.sas}`, progress,
      { fileName: 'Backlog Health Setup 1.8.0.exe', sha256: good, dir, httpsImpl: fakeHttps(data) });
    expect(path.basename(dest)).toBe('Backlog Health Setup 1.8.0.exe');
    expect(fs.readFileSync(dest).equals(data)).toBe(true);
    expect(progress).toHaveBeenCalledWith(100);
  });

  test('hash errado: rejeita e apaga o arquivo', async () => {
    await expect(downloadUpdate('https://h/x.exe', null, { fileName: 'x.exe', sha256: 'b'.repeat(64), dir, httpsImpl: fakeHttps(data) }))
      .rejects.toThrow(/SHA-256/);
    await new Promise(r => setTimeout(r, 50));
    expect(fs.existsSync(path.join(dir, 'x.exe'))).toBe(false);
  });

  test('HTTP diferente de 200 rejeita', async () => {
    await expect(downloadUpdate('https://h/x.exe', null, { dir, httpsImpl: fakeHttps(Buffer.alloc(0), 403) })).rejects.toThrow('HTTP 403');
  });

  test('sem nome informado usa o nome da URL, decodificado', async () => {
    const dest = await downloadUpdate('https://h/v1/Backlog%20Health.exe?sig=1', null, { dir, httpsImpl: fakeHttps(data) });
    expect(path.basename(dest)).toBe('Backlog Health.exe');
  });
});
