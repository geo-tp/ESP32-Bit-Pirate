// Quota is an origin-level estimate, not the physical disk free space.
// Keep at least 256 MiB or 10% in reserve. Existing live capacities are
// counted conservatively; the virtual disk only creates chunks on writes.
export const GIB=1024**3;
export const MAX_DISK_BYTES=256*GIB;
export function chooseDiskSize(quota,usage,reserved=0){
  if(![quota,usage,reserved].every(n=>Number.isFinite(n)&&n>=0))return 0;
  const available=Math.max(0,quota-usage-reserved);
  return Math.max(0,Math.min(MAX_DISK_BYTES,Math.floor((available-Math.max(256*1024**2,available*0.1))/GIB)*GIB));
}
