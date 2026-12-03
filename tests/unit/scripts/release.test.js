const path = require('path');
const r = require('../../../scripts/release');
const { decryptSecret } = require('../../../utils/updateSecret');

describe('parseArgs', () => {
  test('versão e opções', () => {
    expect(r.parseArgs(['1.7.1', '--github', '--notes', 'n.md', '--skip-git']))
      .toEqual({ version: '1.7.1', notesFile: 'n.md', github: true, skipGit: true });
    expect(r.parseArgs([])).toMatchObject({ version: '', github: false });
  });

  test('isValidVersion', () => {
    expect(r.isValidVersion('1.7.1')).toBe(true);
    expect(r.isValidVersion('v1.7.1')).toBe(false);
    expect(r.isValidVersion('1.7')).toBe(false);
  });
});

describe('caminhos e manifesto', () => {
  test('URL base, caminho do blob e nomes dos EXEs', () => {
    expect(r.baseUrlFor('backloghealthsystem', 'builds')).toBe('https://backloghealthsystem.blob.core.windows.net/builds');
    expect(r.blobPath('1.7.1', 'a.exe')).toBe('v1.7.1/a.exe');
    expect(r.exeNames('1.7.1')).toEqual({ setup: 'Backlog Health Setup 1.7.1.exe', portable: 'Backlog Health 1.7.1.exe' });
  });

  test('manifesto no formato que o atualizador lê', () => {
    const { parseManifest } = require('../../../electron/updater');
    const m = r.buildManifest({ version: '1.7.1', notes: 'x', publishedAt: 'T',
      setup: { path: 'v1.7.1/s.exe', sha256: 'c'.repeat(64), size: 1 }, portable: { path: 'v1.7.1/p.exe', sha256: 'd'.repeat(64), size: 2 } });
    expect(m).toMatchObject({ version: '1.7.1', publishedAt: 'T', notes: 'x' });
    expect(parseManifest(JSON.stringify(m))).not.toBeNull();
  });

  test('latest.json é o último upload, com no-cache', () => {
    const plan = r.uploadPlan('1.7.1', 'D', 'D/latest.json');
    expect(plan.map(p => p.name)).toEqual(['v1.7.1/Backlog Health Setup 1.7.1.exe', 'v1.7.1/Backlog Health 1.7.1.exe', 'latest.json']);
    expect(plan[2]).toMatchObject({ contentType: 'application/json', cacheControl: 'no-cache' });
    expect(plan[0].file).toBe(path.join('D', 'Backlog Health Setup 1.7.1.exe'));
  });
});

describe('azUploadArgs', () => {
  const base = { account: 'a', container: 'builds', name: 'latest.json', file: 'f', contentType: 'application/json', cacheControl: 'no-cache' };

  test('sem SAS de escrita usa o login do az', () => {
    const args = r.azUploadArgs(base);
    expect(args).toEqual(expect.arrayContaining(['--auth-mode', 'login', '--overwrite', '--content-type', 'application/json', '--content-cache-control', 'no-cache']));
    expect(args).not.toContain('--sas-token');
  });

  test('com SAS de escrita não usa o login', () => {
    const args = r.azUploadArgs({ ...base, writeSas: 'sp=cw&sig=1' });
    expect(args).toEqual(expect.arrayContaining(['--sas-token', 'sp=cw&sig=1']));
    expect(args).not.toContain('--auth-mode');
  });
});

describe('updateReadme', () => {
  const readme = '**Versão atual: v1.7.0**\n[Backlog Health Setup 1.7.0.exe](x)\n[Backlog Health 1.7.0.exe](y)';
  test('sempre troca a versão; links do GitHub só com --github', () => {
    expect(r.updateReadme(readme, '1.7.1')).toContain('**Versão atual: v1.7.1**');
    expect(r.updateReadme(readme, '1.7.1')).toContain('[Backlog Health Setup 1.7.0.exe](x)');
    expect(r.updateReadme(readme, '1.7.1', { github: true })).toContain('releases/download/v1.7.1/Backlog.Health.Setup.1.7.1.exe');
  });
});

describe('withBuildConfigs', () => {
  function fakeFs() { const files = {}; return { files, writeFileSync: (f, c) => { files[path.basename(f)] = c; } }; }

  test('injeta token e SAS cifrado durante o build e volta os templates no fim', () => {
    const fsImpl = fakeFs();
    let during;
    r.withBuildConfigs('R', { feedbackToken: 'ghp_x', baseUrl: 'https://b', sas: 'sp=r&sig=1' }, () => { during = { ...fsImpl.files }; }, { fsImpl });
    expect(during['feedbackCfg.js']).toContain('ghp_x');
    expect(during['updateCfg.js']).toContain('https://b');
    expect(during['updateCfg.js']).not.toContain('sig=1');
    const enc = during['updateCfg.js'].match(/sas: "([^"]+)"/)[1];
    expect(decryptSecret(enc)).toBe('sp=r&sig=1');
    expect(fsImpl.files['feedbackCfg.js']).toBe(r.FEEDBACK_TEMPLATE);
    expect(fsImpl.files['updateCfg.js']).toBe(r.UPDATE_TEMPLATE);
  });

  test('volta os templates mesmo se o build falhar', () => {
    const fsImpl = fakeFs();
    expect(() => r.withBuildConfigs('R', { feedbackToken: 't', baseUrl: 'b', sas: 's' }, () => { throw new Error('build'); }, { fsImpl })).toThrow('build');
    expect(fsImpl.files['updateCfg.js']).toBe(r.UPDATE_TEMPLATE);
    expect(fsImpl.files['feedbackCfg.js']).toBe(r.FEEDBACK_TEMPLATE);
  });

  test('templates iguais aos arquivos versionados', () => {
    const fs = require('fs');
    const root = path.join(__dirname, '..', '..', '..');
    expect(fs.readFileSync(path.join(root, 'utils', 'updateCfg.js'), 'utf8').replace(/\r\n/g, '\n')).toBe(r.UPDATE_TEMPLATE);
    expect(fs.readFileSync(path.join(root, 'utils', 'feedbackCfg.js'), 'utf8').replace(/\r\n/g, '\n')).toBe(r.FEEDBACK_TEMPLATE);
  });
});

describe('putBlob (upload pela API REST com o SAS de escrita)', () => {
  const { EventEmitter } = require('events');
  const { Writable, Readable } = require('stream');

  test('monta o PUT do blob com tipo, versão, tamanho e cache', () => {
    const { url, options } = r.putBlobRequest({ baseUrl: 'https://c.blob.core.windows.net/builds', name: 'v1.7.1/Backlog Health 1.7.1.exe',
      writeSas: 'sp=rcw&sig=1', contentType: 'application/json', cacheControl: 'no-cache', size: 42 });
    expect(url.toString()).toBe('https://c.blob.core.windows.net/builds/v1.7.1/Backlog%20Health%201.7.1.exe?sp=rcw&sig=1');
    expect(options.method).toBe('PUT');
    expect(options.headers).toMatchObject({ 'x-ms-blob-type': 'BlockBlob', 'Content-Length': 42, 'Content-Type': 'application/json', 'x-ms-blob-cache-control': 'no-cache' });
  });

  function fakeHttps(status, sink) {
    return {
      request: (_url, _opts, cb) => {
        const req = new Writable({ write(c, _e, done) { sink.push(c); done(); } });
        req.on('finish', () => {
          const res = new EventEmitter(); res.statusCode = status;
          cb(res); res.emit('data', status === 201 ? '' : '<Error>AuthorizationPermissionMismatch</Error>'); res.emit('end');
        });
        return req;
      },
    };
  }
  const fsImpl = { statSync: () => ({ size: 3 }), createReadStream: () => Readable.from([Buffer.from('abc')]) };

  test('201 resolve e envia o conteúdo do arquivo', async () => {
    const sink = [];
    await r.putBlob({ baseUrl: 'https://c/b', name: 'latest.json', file: 'f', writeSas: 's' }, { httpsImpl: fakeHttps(201, sink), fsImpl });
    expect(Buffer.concat(sink).toString()).toBe('abc');
  });

  test('outro status rejeita com o motivo do Azure', async () => {
    await expect(r.putBlob({ baseUrl: 'https://c/b', name: 'latest.json', file: 'f', writeSas: 's' }, { httpsImpl: fakeHttps(403, []), fsImpl }))
      .rejects.toThrow(/HTTP 403 .*AuthorizationPermissionMismatch/);
  });
});
