import { describe, expect, it } from 'vitest';
import { sshArgs } from '../src/core/ssh.ts';

const system = { id: 'pve', name: 'pve', type: 'pve' as const, host: '192.0.2.21', user: 'root' };

describe('arguments for ssh', () => {
  it('takes the passphrase from the keychain on the Mac, never asks, and passes the request as one word', () => {
    expect(sshArgs(system, 'pruefen', '/k', 'darwin')).toEqual(['-i', '/k', '-o', 'IdentitiesOnly=yes', '-o', 'UseKeychain=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'root@192.0.2.21', 'pruefen']);
  });

  it('leaves out UseKeychain elsewhere, which only the ssh of the Mac knows', () => {
    expect(sshArgs(system, 'pruefen', '/k', 'win32')).not.toContain('UseKeychain=yes');
  });
});
