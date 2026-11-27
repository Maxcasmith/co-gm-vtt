// The admin panel's proof of login: /api/admin/auth trades the license owner's account password for a
// short-lived token, and every admin request sends it in this header (api src/adminAuth.ts).
export function adminTokenHeader(adminToken: string): Record<string, string> {
  return { 'x-admin-token': adminToken };
}
