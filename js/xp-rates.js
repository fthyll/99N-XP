// js/xp-rates.js — XP per action, only the values that have a real source.
// The Fandom Experience page documents donation XP exactly; it does NOT publish
// XP per building/hero/achievement upgrade. Those stay `null` on purpose: a null
// means "not documented", never zero and never a guess. Fill a value only with
// a citation, then drop the matching note below.
export const XP_RATES = {
  source: 'https://clashofclans.fandom.com/wiki/Experience',
  donation: { troop: 1, spell: 5, siege: 30 },
  buildings: { xpPerUpgrade: null },
  heroes: { xpPerLevel: null },
  achievements: { xpEach: null },
  notes: [
    'XP upgrade bangunan/hero tidak terdokumentasi resmi',
    'XP achievement tidak terdokumentasi resmi (nilainya berbeda per achievement)',
    'Donasi: 1 XP per housing space troop, 5 XP per housing space spell, 30 XP per siege machine',
    'Nilai null berarti belum ada sumber resmi — jangan diisi tebakan',
  ],
};
