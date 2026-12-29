import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export function atlasEvidenceDir() {
  const configured=process.env.ATLAS_EVIDENCE_DIR;
  if(!configured) return mkdtempSync(join(tmpdir(),'zapflow-atlas-evidence-'));
  const directory=resolve(configured);
  mkdirSync(directory,{recursive:true});
  return directory;
}