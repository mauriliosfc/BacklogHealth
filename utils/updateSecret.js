// Cifra do SAS de leitura do Azure Blob embutido no EXE (utils/updateCfg.js).
//
// Importante: a chave para decifrar viaja junto com o app, então isto só impede a leitura casual
// do token (abrir o EXE e procurar "sig="). A proteção real é o próprio SAS: só leitura, só o
// contêiner de builds, com validade — nunca embutir a chave da conta. Ver docs/decisions.md.
const crypto = require('crypto');

const PREFIX = 'bh1';
// Semente fixa do app (não é segredo de verdade — ver o comentário acima)
const SEED = 'BacklogHealth::updates::2026-12';

function _key(salt) {
  return crypto.scryptSync(SEED, salt, 32);
}

// Retorna "bh1.<salt>.<iv>.<tag>.<dados>" (base64url)
function encryptSecret(plain) {
  if (!plain) return '';
  const salt = crypto.randomBytes(16);
  const iv   = crypto.randomBytes(12);
  const c    = crypto.createCipheriv('aes-256-gcm', _key(salt), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [PREFIX, salt, iv, c.getAuthTag(), data].map(x => typeof x === 'string' ? x : x.toString('base64url')).join('.');
}

// Devolve o texto original, ou '' se vazio, de outro formato ou adulterado
function decryptSecret(enc) {
  try {
    const [p, salt, iv, tag, data] = String(enc || '').split('.');
    if (p !== PREFIX || !data) return '';
    const b = s => Buffer.from(s, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', _key(b(salt)), b(iv));
    d.setAuthTag(b(tag));
    return Buffer.concat([d.update(b(data)), d.final()]).toString('utf8');
  } catch (_) {
    return '';
  }
}

module.exports = { encryptSecret, decryptSecret };
