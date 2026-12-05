import { readFileSync, writeFileSync } from 'node:fs';
const [policyPath, auditPath] = process.argv.slice(2);
const policy = JSON.parse(readFileSync(policyPath, 'utf8'));
const audit = JSON.parse(readFileSync(auditPath, 'utf8'));
// pnpm's registry audit report includes metadata and a complete advisories map.
if (
  audit.error ||
  !audit.metadata?.vulnerabilities ||
  !audit.advisories ||
  typeof audit.advisories !== 'object' ||
  Array.isArray(audit.advisories)
)
  throw new Error('Dependency audit unavailable or unsupported');
const advisories = Object.values(audit.advisories);
const vulnerabilities = advisories.map((row) => {
  if (
    !row.id ||
    typeof row.module_name !== 'string' ||
    !['low', 'moderate', 'high', 'critical'].includes(row.severity)
  )
    throw new Error('Incomplete advisory record');
  return { id: String(row.id), package: row.module_name, severity: row.severity };
});
for (const severity of ['high', 'critical']) {
  if (
    !Number.isInteger(audit.metadata.vulnerabilities[severity]) ||
    audit.metadata.vulnerabilities[severity] >
      vulnerabilities.filter((row) => row.severity === severity).length
  )
    throw new Error('Incomplete high-severity audit coverage');
}
writeFileSync(policyPath, JSON.stringify({ ...policy, vulnerabilities, auditComplete: true }));
