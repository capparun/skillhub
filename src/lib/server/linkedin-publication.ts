import fs from 'node:fs';
import path from 'node:path';
import { readAcceptanceBundle } from '../../../scripts/lib/linkedin-acceptance-guard.mjs';
import { HttpError } from './http';

export function requireLinkedinAcceptance(release: {product:string; version:string; sha256:string},storageRoot:string) {
  if(release.product!=='soho-sourcing')return;
  if(!/^[a-f0-9]{64}$/.test(release.sha256))throw new HttpError(409,'acceptance_required','发布包哈希无效');
  const manifest=path.join(storageRoot,'acceptance','soho-sourcing',release.sha256,'acceptance.json');
  try { readAcceptanceBundle(release,manifest,{fs,path}); }
  catch { throw new HttpError(409,'acceptance_required','缺少与此发布包匹配的 Mac、Windows 真机验收证据，或证据不完整。请先完成验收并登记证据包。'); }
}
