const { encryptSecret, decryptSecret } = require('../../../utils/updateSecret');

const SAS = 'sp=r&st=2026-01-01T00:00:00Z&se=2030-01-01T00:00:00Z&spr=https&sv=2026-02-06&sr=c&sig=abc%2Bdef%3D';

describe('encryptSecret / decryptSecret', () => {
  test('volta o texto original', () => {
    expect(decryptSecret(encryptSecret(SAS))).toBe(SAS);
  });

  test('o texto cifrado não contém o token em claro', () => {
    const enc = encryptSecret(SAS);
    expect(enc.startsWith('bh1.')).toBe(true);
    expect(enc).not.toContain('sig=');
    expect(enc).not.toContain('sp=r');
  });

  test('cada cifra é diferente (salt e IV aleatórios)', () => {
    expect(encryptSecret(SAS)).not.toBe(encryptSecret(SAS));
  });

  test('vazio, formato errado ou adulterado → string vazia', () => {
    expect(encryptSecret('')).toBe('');
    expect(decryptSecret('')).toBe('');
    expect(decryptSecret('sp=r&sig=x')).toBe('');
    const enc = encryptSecret(SAS);
    const tampered = enc.slice(0, -2) + (enc.endsWith('A') ? 'BB' : 'AA');
    expect(decryptSecret(tampered)).toBe('');
  });
});
