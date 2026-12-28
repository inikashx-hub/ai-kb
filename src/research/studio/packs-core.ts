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

const CODE_PACK_IDS: readonly string[] = [
  'software-engineering',
  'coding',
  'code',
  'engineering',
  'swe',
];

const CODE_MANIFEST: PackManifest = {
  id: 'software-engineering',
  profile: 'code',
  memory: { namespace: 'code' },
  capabilities: {
    showStudio: false,
    showAudioCoach: false,
    showCodingTools: true,
    codingMode: true,
    navPacksLabel: 'Docs',
    navJourneyLabel: 'Risk Log',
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

function cloneManifest(base: PackManifest, id: string, namespace: string): PackManifest {
  return {
    id,
    profile: base.profile,
    memory: { namespace },
    capabilities: { ...base.capabilities },
    slashCommands: [...base.slashCommands],
  };
}

const CODE_PACK_ID_PATTERN_RE = /^(?:software-eng(?:ineering)?|coding-pack|code-pack)(?:[-_][a-z0-9]+)*$/i;

const NON_CODE_PACK_HINT_RE =
  /(?:^|[-_])(?:notes|study|bio|med|medical|exam|history|upsc|reading|essay|vocab|english|quant|maths|reasoning|banking|ssc|prelims|mains|interview|polity|economy|geography|literature|philosophy|sociology|law|ga|gk|rbi|sbi|ibps|nabard|sebi)(?:$|[-_])/i;

export function resolvePackManifestById(packId = ''): PackManifest {
  const clean = String(packId || '').trim().toLowerCase();
  if (!clean) return cloneManifest(STUDY_MANIFEST, STUDY_MANIFEST.id, STUDY_MANIFEST.memory.namespace);
  if (CODE_PACK_IDS.includes(clean) || (CODE_PACK_ID_PATTERN_RE.test(clean) && !NON_CODE_PACK_HINT_RE.test(clean))) {
    return cloneManifest(CODE_MANIFEST, clean, CODE_MANIFEST.memory.namespace);
  }
  return cloneManifest(STUDY_MANIFEST, clean, clean);
}
