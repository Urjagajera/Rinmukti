/** Largest invoice file an owner may upload, in MB. Same MAX_UPLOAD_MB variable as the API (default 4: Amplify refuses requests over 6 MB, and a file grows by a third on the way). */
export function maxUploadMb(): number {
  const n = Number(process.env.MAX_UPLOAD_MB);
  return Number.isFinite(n) && n > 0 ? n : 4;
}
