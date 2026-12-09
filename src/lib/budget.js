// Budget constants and the printer first-entry script check.
//
// Acceptance: when a printer window first enters and has not yet selected a
// batch, the script bodies it fetches must total <= 180 KiB. Full-batch files
// must be <= 8 MiB.
export const PRINTER_SCRIPT_BUDGET_BYTES = 180 * 1024;
export const BATCH_FILE_BUDGET_BYTES = 8 * 1024 * 1024;

// The set of scripts the printer landing page loads before a batch is chosen.
// Kept in one place so the server tracker and the acceptance test agree.
export const PRINTER_ENTRY_SCRIPTS = [
  'js/printer-entry.js',
  'js/shared/ui.js',
];

export function checkPrinterScriptBudget(scriptBytesMap, scripts = PRINTER_ENTRY_SCRIPTS) {
  const total = scripts.reduce((sum, s) => sum + (scriptBytesMap[s] || 0), 0);
  return {
    total,
    budget: PRINTER_SCRIPT_BUDGET_BYTES,
    ok: total <= PRINTER_SCRIPT_BUDGET_BYTES,
    perScript: Object.fromEntries(scripts.map((s) => [s, scriptBytesMap[s] || 0])),
  };
}
