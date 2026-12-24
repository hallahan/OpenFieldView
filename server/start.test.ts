import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultDataFolder } from './start.mjs';

describe("where a server's data goes unless it is told otherwise", () => {
  it('is the place each system keeps a program\'s data', () => {
    expect(defaultDataFolder('win32', { ProgramData: 'C:\\ProgramData' })).toBe(join('C:\\ProgramData', 'OpenFieldView'));
    expect(defaultDataFolder('win32', {})).toBe(join('C:\\ProgramData', 'OpenFieldView'));
    expect(defaultDataFolder('darwin', {})).toBe(join(homedir(), 'Library', 'Application Support', 'OpenFieldView'));
    expect(defaultDataFolder('linux', {})).toBe(join(homedir(), '.local', 'share', 'openfieldview'));
    expect(defaultDataFolder('linux', { XDG_DATA_HOME: '/data' })).toBe(join('/data', 'openfieldview'));
  });
});
