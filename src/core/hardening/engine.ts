import { createArchiveOperations } from './archive';
import type { HardeningDependencies, HardeningEngine } from './hardening-contract';
import { createScratchRegistry } from './scratch';

export function createHardeningEngine(dependencies: HardeningDependencies): HardeningEngine {
  const registry = createScratchRegistry(dependencies);
  const unimplemented = async (): Promise<never> => {
    throw new Error('CS-104 Slice 2: destination diagnostics unimplemented');
  };
  return {
    ...registry,
    ...createArchiveOperations(dependencies.database, registry),
    beginDocument: unimplemented,
    recordDestination: unimplemented,
    inspectDestination: unimplemented,
  };
}
