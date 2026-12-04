// Evidence-based verification. Deterministic rules only; the language model never assigns a badge.
//  - officially_confirmed: an admin-attached official record on an official government domain.
//  - disputed: conflicting credible evidence (admin-attached conflicting report or model-detected conflict,
//    which always opens a human review task).
//  - corroborated: >= 2 independent groups (publisher/owner; wire copy collapses to one group).
//  - unverified_single_source: everything else.

const OFFICIAL_SUFFIXES = ['.gov.in', '.nic.in', 'gov.in', 'nic.in', 'sansad.in', 'eci.gov.in', 'pib.gov.in', 'mea.gov.in', 'sci.gov.in'];
export function isOfficialUrl(u) {
  try {
    const url = new URL(u);
    if (url.protocol !== 'https:') return false;
    const h = url.hostname.toLowerCase();
    return OFFICIAL_SUFFIXES.some((s) => h === s.replace(/^\./, '') || h.endsWith(s.startsWith('.') ? s : `.${s}`));
  } catch { return false; }
}

const HIGH_STAKES = ['election_result', 'unrest', 'national_security', 'communal', 'legal'];

/**
 * @param {{groups:string[], wireOnly:boolean, evidence:{kind:string}[], conflictDetected:boolean, sensitivity:Record<string,boolean>}} input
 */
export function computeVerification({ groups, evidence = [], conflictDetected = false, sensitivity = {}, reviewMode = 'flag' }) {
  const independent = new Set(groups);
  const reasons = [];
  const caveats = [];
  const review = [];
  let status;
  const official = evidence.some((e) => e.kind === 'official_record');
  const conflicting = evidence.some((e) => e.kind === 'conflicting_report') || conflictDetected;
  if (conflicting) {
    status = 'disputed';
    reasons.push('conflicting credible evidence');
    review.push('disputed');
    caveats.push('Reports conflict on material facts; see sources.');
  } else if (official) {
    status = 'officially_confirmed';
    reasons.push('official record attached');
  } else if (independent.size >= 2) {
    status = 'corroborated';
    reasons.push(`${independent.size} independent source groups`);
  } else {
    status = 'unverified_single_source';
    reasons.push('single independent source');
  }
  const wireGroups = [...independent].filter((g) => g.startsWith('wire:') || g.startsWith('copy:'));
  if (groups.length > 1 && independent.size === 1 && wireGroups.length === 1) {
    caveats.push(`Multiple outlets carry the same ${wireGroups[0].startsWith('wire:') ? wireGroups[0].slice(5) + ' wire' : 'syndicated'} report; this is not independent corroboration.`);
  }
  const flags = HIGH_STAKES.filter((k) => sensitivity[k]);
  const weak = status === 'unverified_single_source';
  let hold = false;
  if (flags.length && weak) {
    caveats.unshift(`UNVERIFIED high-stakes report (${flags.join(', ').replace(/_/g, ' ')}) from a single source.`);
    review.push(`high_stakes_single_source:${flags.join(',')}`);
    if (reviewMode === 'hold') hold = true;
  }
  if (sensitivity.defamation_risk) {
    review.push('potential_defamation');
    if (weak) { hold = true; caveats.push('Contains allegations against identifiable parties; attributed, not established.'); }
  }
  if (sensitivity.communal && weak) hold = true;
  return { status, independentCount: independent.size, reasons, caveats, reviewReasons: review, hold };
}
