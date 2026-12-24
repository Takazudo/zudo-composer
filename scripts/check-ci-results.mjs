// The `validate` aggregate job: branch protection requires that one check, so
// it fails unless every validation job it needs succeeded (skipped and
// cancelled count as failures).
const results = (process.env.RESULTS ?? "").split(/\s+/).filter(Boolean);
console.log(`Validation job results: ${results.join(", ") || "(none)"}`);
if (results.length === 0 || results.some(result => result !== "success")) process.exit(1);
