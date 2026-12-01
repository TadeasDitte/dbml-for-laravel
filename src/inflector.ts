/**
 * Small English inflector, enough to mirror what Laravel's `Str::plural`
 * does for the table names `constrained()` and `foreignIdFor()` guess.
 */

const IRREGULAR: Record<string, string> = {
  person: 'people',
  man: 'men',
  woman: 'women',
  child: 'children',
  tooth: 'teeth',
  foot: 'feet',
  goose: 'geese',
  mouse: 'mice',
  louse: 'lice',
  ox: 'oxen',
  die: 'dice',
  quiz: 'quizzes',
  cactus: 'cacti',
  focus: 'foci',
  fungus: 'fungi',
  nucleus: 'nuclei',
  radius: 'radii',
  stimulus: 'stimuli',
  syllabus: 'syllabi',
  alumnus: 'alumni',
  corpus: 'corpora',
  genus: 'genera',
  analysis: 'analyses',
  basis: 'bases',
  crisis: 'crises',
  diagnosis: 'diagnoses',
  ellipsis: 'ellipses',
  hypothesis: 'hypotheses',
  oasis: 'oases',
  parenthesis: 'parentheses',
  synopsis: 'synopses',
  thesis: 'theses',
  appendix: 'appendices',
  index: 'indices',
  matrix: 'matrices',
  vertex: 'vertices',
  axis: 'axes',
  criterion: 'criteria',
  phenomenon: 'phenomena',
  datum: 'data',
  medium: 'media',
  memorandum: 'memoranda',
  bacterium: 'bacteria',
  curriculum: 'curricula',
  leaf: 'leaves',
  loaf: 'loaves',
  thief: 'thieves',
  knife: 'knives',
  life: 'lives',
  wife: 'wives',
  wolf: 'wolves',
  shelf: 'shelves',
  half: 'halves',
  calf: 'calves',
  self: 'selves',
  elf: 'elves',
  hoof: 'hooves',
  scarf: 'scarves',
  echo: 'echoes',
  hero: 'heroes',
  potato: 'potatoes',
  tomato: 'tomatoes',
  volcano: 'volcanoes',
  torpedo: 'torpedoes',
  veto: 'vetoes',
  buffalo: 'buffaloes',
  mango: 'mangoes',
};

/** Words that are the same in singular and plural. */
const UNCOUNTABLE = new Set([
  'equipment', 'information', 'rice', 'money', 'species', 'series', 'fish',
  'sheep', 'deer', 'news', 'audio', 'bison', 'chassis', 'data', 'feedback',
  'furniture', 'gold', 'knowledge', 'luggage', 'media', 'metadata', 'music',
  'offspring', 'police', 'staff', 'traffic', 'swine', 'aircraft', 'moose',
]);

/** Pluralize a single lower-case word. */
function pluralizeWord(word: string): string {
  const lower = word.toLowerCase();
  if (UNCOUNTABLE.has(lower)) {
    return word;
  }
  if (IRREGULAR[lower]) {
    return matchCase(word, IRREGULAR[lower]);
  }
  // Already looks plural; leave it be.
  if (/(?:[^aeiou]s|ses|zes|xes|ches|shes|ies|ves)$/i.test(word) && !/ss$/i.test(word)) {
    return word;
  }
  if (/[^aeiou]y$/i.test(word)) {
    return word.slice(0, -1) + 'ies';
  }
  if (/(?:s|x|z|ch|sh)$/i.test(word)) {
    return word + 'es';
  }
  if (/[^aeiou]o$/i.test(word)) {
    // Most consonant+o nouns that take -es are in IRREGULAR; default to -s.
    return word + 's';
  }
  if (/fe$/i.test(word)) {
    return word.slice(0, -2) + 'ves';
  }
  if (/[lr]f$/i.test(word)) {
    return word.slice(0, -1) + 'ves';
  }
  return word + 's';
}

function matchCase(source: string, replacement: string): string {
  if (source === source.toUpperCase() && source !== source.toLowerCase()) {
    return replacement.toUpperCase();
  }
  if (source[0] === source[0]?.toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * Pluralize the last word of a snake_cased identifier, the way Laravel does
 * when it derives a table name (`blog_post` -> `blog_posts`).
 */
export function pluralize(identifier: string): string {
  const parts = identifier.split('_');
  parts[parts.length - 1] = pluralizeWord(parts[parts.length - 1]);
  return parts.join('_');
}

/** `BlogPost` / `blogPost` -> `blog_post`. */
export function snake(value: string): string {
  return value
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[\s\-]+/g, '_')
    .toLowerCase();
}

/** Table name Laravel would derive from a model class name. */
export function tableForModel(className: string): string {
  const base = className.split('\\').pop() ?? className;
  return pluralize(snake(base));
}
