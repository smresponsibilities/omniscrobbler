import { createInspector } from '../triage/inspector';
import { createArchiveOperations } from './archive';
import type { HardeningDependencies, HardeningEngine } from './hardening-contract';
import { createScratchRegistry } from './scratch';

export function createHardeningEngine(dependencies: HardeningDependencies): HardeningEngine {
  const registry = createScratchRegistry(dependencies);
  const inspector = createInspector(dependencies.database, dependencies.now);
  return {
    ...registry,
    ...createArchiveOperations(dependencies.database, registry),
    beginDocument: inspector.beginDocument,
    recordDestination: inspector.recordDestination,
    inspectDestination: inspector.inspectDestination,
  };
}
