const LIBELLES = new Map<string, string>([
  ['SUPPORT_N1', 'Support N1'],
  ['FACTU', 'Facturation'],
  ['ONBOARDING', 'Onboarding'],
  ['CC_BO', 'Back-Office'],
  ['VIP_CARE', 'Rétention & VIP'],
])

export function libelleSkill(code: string) {
  return LIBELLES.get(code.trim().toUpperCase()) ?? code
}

export function normaliserCleSkill(valeur: string) {
  return valeur.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s_-]+/g, '')
}
