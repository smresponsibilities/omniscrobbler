const { execSync } = require('child_process');

const testFiles = [
  'src/core/rules-editor.test.ts',
  'src/core/backup.test.ts',
  'src/connectors/index.test.ts',
];

testFiles.forEach((file) => {
  try {
    console.log(`\n=== Running tests for ${file} ===`);
    execSync(`npx vitest run ${file}`, { stdio: 'pipe', cwd: 'D:\\\\content-scrobbler' });
    console.log(`✓ ${file} PASSED`);
  } catch (error) {
    console.error(`✗ ${file} FAILED`);
    console.error(error.stdout?.toString() || error.message);
  }
});
