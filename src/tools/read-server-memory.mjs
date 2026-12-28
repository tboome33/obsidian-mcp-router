import { MEMORY_FORMAT, readServerMemory } from '../helpers/server-memory.mjs';

/** The dedicated server's memory, for a router whose host gave it that server's address. Reads only. */
export async function readServerMemoryTool() {
  return { format: MEMORY_FORMAT, memory: await readServerMemory() };
}
