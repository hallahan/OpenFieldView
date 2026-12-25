import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultDataFolder, lanAddresses } from './start.mjs';

describe('the addresses other devices open the site at', () => {
  it('are the ones on real networks first, without those no other device is on', () => {
    const on = (address: string, internal = false, family = 'IPv4') => ({ address, internal, family }) as never;
    expect(
      lanAddresses({
        'vEthernet (WSL)': [on('172.20.0.1')],
        'Loopback Pseudo-Interface 1': [on('127.0.0.1', true)],
        Ethernet: [on('169.254.10.20')],
        'Wi-Fi': [on('fe80::1', false, 'IPv6'), on('192.168.1.28')],
      }),
    ).toEqual(['192.168.1.28', '172.20.0.1']);
  });
});

describe("where a server's data goes unless it is told otherwise", () => {
  it('is the place each system keeps a program\'s data', () => {
    expect(defaultDataFolder('win32', { ProgramData: 'C:\\ProgramData' })).toBe(join('C:\\ProgramData', 'OpenFieldView'));
    expect(defaultDataFolder('win32', {})).toBe(join('C:\\ProgramData', 'OpenFieldView'));
    expect(defaultDataFolder('darwin', {})).toBe(join(homedir(), 'Library', 'Application Support', 'OpenFieldView'));
    expect(defaultDataFolder('linux', {})).toBe(join(homedir(), '.local', 'share', 'openfieldview'));
    expect(defaultDataFolder('linux', { XDG_DATA_HOME: '/data' })).toBe(join('/data', 'openfieldview'));
  });
});
