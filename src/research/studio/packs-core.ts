export interface PackManifest {
  id: string;
  profile: 'code' | 'study';
  memory: { namespace: string };
  capabilities: {
    showStudio: boolean;
    showAudioCoach: boolean;
    showCodingTools: boolean;
    codingMode: boolean;
    navPacksLabel: string;
    navJourneyLabel: string;
    moreMenuAriaLabel: string;
  };
  slashCommands: string[];
}

const CODE_MANIFEST: PackManifest = {
  id: 'software-engineering',
  profile: 'code',
  memory: { namespace: 'code' },
  capabilities: {
    showStudio: false,
    showAudioCoach: false,
    showCodingTools: true,
    codingMode: true,
    navPacksLabel: 'Repos',
    navJourneyLabel: 'History',
    moreMenuAriaLabel: 'More coding tools',
  },
  slashCommands: ['/plan', '/localize', '/ship', '/security', '/rewind', '/lsp', '/tasks'],
};

const STUDY_MANIFEST: PackManifest = {
  id: 'study',
  profile: 'study',
  memory: { namespace: 'study' },
  capabilities: {
    showStudio: true,
    showAudioCoach: true,
    showCodingTools: false,
    codingMode: false,
    navPacksLabel: 'Packs',
    navJourneyLabel: 'Journey',
    moreMenuAriaLabel: 'More workspace tools',
  },
  slashCommands: ['/study', '/quiz', '/review', '/tasks'],
};

export function resolvePackManifestById(packId = ''): PackManifest {
  const clean = String(packId || '').trim().toLowerCase();
  if (!clean) return STUDY_MANIFEST;
  if (
    clean === 'software-engineering' ||
    clean === 'coding' ||
    clean === 'code' ||
    clean === 'engineering' ||
    clean.includes('software') ||
    clean.includes('coding')
  ) {
    return { ...CODE_MANIFEST, id: clean };
  }
  return { ...STUDY_MANIFEST, id: clean, memory: { namespace: clean } };
}
