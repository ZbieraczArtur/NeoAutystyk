const COLLECTION_TYPES = { figures: 'figure', ideologies: 'ideology', parties: 'party', users: 'user' };

export async function loadProfiles() {
  if (typeof window.loadPoliticalProfiles !== 'function') {
    throw new Error('Nie udało się podłączyć wspólnej bazy NeoAutystyka.');
  }

  const sharedData = await window.loadPoliticalProfiles({ includeExportCodes: false });
  const profiles = Object.entries(COLLECTION_TYPES).flatMap(([collection, type]) =>
    (sharedData[collection] || []).map(profile => normalizeProfile(profile, collection, type))
  );
  const ids = new Set();
  for (const profile of profiles) {
    if (!profile.id || ids.has(profile.id)) {
      throw new Error(`Brakujący lub powtórzony identyfikator profilu: ${profile.name || 'bez nazwy'}.`);
    }
    ids.add(profile.id);
  }

  return {
    manifest: {
      version: sharedData.version,
      defaultMatchingMode: sharedData.defaultMatchingMode,
      exportCodeFormat: sharedData.exportCodeFormat
    },
    profiles
  };
}

export function normalizeProfile(profile, collection, fallbackType = 'user') {
  const type = profile?.type || COLLECTION_TYPES[collection] || fallbackType;
  const id = String(profile?.id || `${type}:${profile?.key || profile?.name || 'profile'}`);
  return {
    ...profile,
    id,
    type,
    name: String(profile?.name || profile?.key || 'Profil bez nazwy'),
    logo: String(profile?.logo || ''),
    tags: Array.isArray(profile?.tags) ? profile.tags : []
  };
}