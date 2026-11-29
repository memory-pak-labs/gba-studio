import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const gameplayDevkitArm = process.env.DEVKITARM ?? join(process.env.DEVKITPRO ?? '/opt/devkitpro', 'devkitARM');

export async function verifyGameplayElf(rom, elf, scratch) {
  const rawPath = join(scratch, 'linked.gba');
  const objcopy = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objcopy');
  execFileSync(objcopy, ['-O', 'binary', elf, rawPath]);
  const raw = await readFile(rawPath);
  // gbafix fills the cartridge header. The entry branch and payload must match the ELF.
  if (raw.length !== rom.length || !raw.subarray(0, 4).equals(rom.subarray(0, 4))
    || !raw.subarray(0xc0).equals(rom.subarray(0xc0))) throw Error('O ELF não corresponde à ROM do piloto.');
}
