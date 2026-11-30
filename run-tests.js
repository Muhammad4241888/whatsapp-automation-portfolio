// run-tests.js
// Runs every test file, one after the other, and shows a short summary.
// Use it after ANY change to the code:   node run-tests.js

const { spawnSync } = require("child_process");

const testFiles = [
  "negotiation-test.js",
  "columns-test.js",
  "db-test.js",
  "stock-test.js",
  "orders-test.js",
  "backup-test.js",
  "owner-test.js",
  "doctor-test.js",
  "export-chats-test.js",
  "server-test.js",
];

let allPassed = true;
let totalChecks = 0;

for (const file of testFiles) {
  // "--no-warnings" hides Node's harmless "SQLite is experimental" notice
  const result = spawnSync(process.execPath, ["--no-warnings", file], { cwd: __dirname, encoding: "utf8" });
  const output = (result.stdout || "") + (result.stderr || "");

  const checks = (output.match(/^PASS/gm) || []).length;
  const passed = result.status === 0 && output.includes("All tests passed");

  totalChecks += checks;
  if (!passed) {
    allPassed = false;
    console.log(`FAILED  ${file}\n${output}`);
  } else {
    console.log(`passed  ${file.padEnd(24)} ${checks} checks`);
  }
}

console.log(allPassed ? `\nEverything is fine (${totalChecks} checks).` : "\nSOMETHING FAILED. Do not deploy until it is fixed.");
process.exit(allPassed ? 0 : 1);
