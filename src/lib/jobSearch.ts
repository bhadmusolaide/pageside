export const JOB_SEARCH_PROFILE_KEY = 'sr-job-search-profile';

export interface JobSearchProfile {
  roleKeywords: string[];
  locations: string[];
  mustHave: string[];
  dealBreakers: string[];
  preferences: string[];
}

export interface JobListing {
  title: string;
  company: string;
  location?: string;
  description?: string;
  workArrangement?: string;
  industry?: string;
  companyStage?: string;
}

export type JobFitCategory = 'roleKeywords' | 'locations' | 'mustHave' | 'preferences';

export interface JobFitEvaluation {
  score: number | null;
  confidenceScore: number;
  confidence: 'low' | 'medium' | 'high';
  matchedCriteria: Array<{ category: JobFitCategory; value: string }>;
  missingCriteria: Array<{ category: JobFitCategory; value: string }>;
  matchedDealBreakers: string[];
}

export const DEFAULT_JOB_SEARCH_PROFILE: JobSearchProfile = {
  roleKeywords: [],
  locations: [],
  mustHave: [],
  dealBreakers: [],
  preferences: [],
};

const CATEGORY_WEIGHTS: Record<JobFitCategory, number> = {
  roleKeywords: 40,
  locations: 25,
  mustHave: 25,
  preferences: 10,
};

const CATEGORIES: JobFitCategory[] = ['roleKeywords', 'locations', 'mustHave', 'preferences'];

export function parseJobCriteria(value: string): string[] {
  const seen = new Set<string>();
  return value
    .split(/[\n,;]+/)
    .map(item => item.trim())
    .filter(item => {
      const key = normalize(item);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function isJobSearchProfile(value: unknown): value is JobSearchProfile {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Partial<JobSearchProfile>;
  return CATEGORIES.every(category =>
    Array.isArray(profile[category]) && profile[category]!.every(item => typeof item === 'string')
  ) && Array.isArray(profile.dealBreakers) &&
    profile.dealBreakers.every(item => typeof item === 'string');
}

function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function matchesPhrase(text: string, criterion: string): boolean {
  const normalizedText = ` ${normalize(text)} `;
  const normalizedCriterion = normalize(criterion);
  return Boolean(normalizedCriterion && normalizedText.includes(` ${normalizedCriterion} `));
}

function matchCriteria(
  criteria: string[],
  category: JobFitCategory,
  text: string
): { matched: JobFitEvaluation['matchedCriteria']; missing: JobFitEvaluation['missingCriteria'] } {
  const matched: JobFitEvaluation['matchedCriteria'] = [];
  const missing: JobFitEvaluation['missingCriteria'] = [];
  for (const value of criteria) {
    (matchesPhrase(text, value) ? matched : missing).push({ category, value });
  }
  return { matched, missing };
}

function confidenceFor(listing: JobListing): Pick<JobFitEvaluation, 'confidence' | 'confidenceScore'> {
  const available = [
    { value: listing.title, weight: 35 },
    { value: listing.location, weight: 25 },
    { value: listing.description, weight: 40 },
  ];
  const confidenceScore = available.reduce(
    (total, field) => total + (field.value?.trim() ? field.weight : 0),
    0
  );
  return {
    confidenceScore,
    confidence: confidenceScore >= 75 ? 'high' : confidenceScore >= 40 ? 'medium' : 'low',
  };
}

export function evaluateJobFit(
  listing: JobListing,
  profile: JobSearchProfile
): JobFitEvaluation {
  const allText = [
    listing.title,
    listing.company,
    listing.location,
    listing.description,
    listing.workArrangement,
    listing.industry,
    listing.companyStage,
  ].filter(Boolean).join(' ');
  const searchableText = [listing.title, listing.description, listing.workArrangement, listing.industry, listing.companyStage]
    .filter(Boolean)
    .join(' ');

  const matchedCriteria: JobFitEvaluation['matchedCriteria'] = [];
  const missingCriteria: JobFitEvaluation['missingCriteria'] = [];
  let weightedScore = 0;
  let configuredWeight = 0;

  for (const category of CATEGORIES) {
    const criteria = profile[category];
    if (criteria.length === 0) continue;

    const criterionText = category === 'locations' ? listing.location ?? '' : searchableText;
    const result = matchCriteria(criteria, category, criterionText);
    matchedCriteria.push(...result.matched);
    missingCriteria.push(...result.missing);

    const weight = CATEGORY_WEIGHTS[category];
    configuredWeight += weight;
    const categoryMatch = category === 'roleKeywords' || category === 'locations'
      ? Number(result.matched.length > 0)
      : result.matched.length / criteria.length;
    weightedScore += categoryMatch * weight;
  }

  const matchedDealBreakers = profile.dealBreakers.filter(value => matchesPhrase(allText, value));
  const hasCriteria = configuredWeight > 0 || matchedDealBreakers.length > 0;
  const score = !hasCriteria
    ? null
    : matchedDealBreakers.length > 0
      ? 0
      : configuredWeight > 0
        ? Math.round((weightedScore / configuredWeight) * 100)
        : 100;

  return {
    score,
    ...confidenceFor(listing),
    matchedCriteria,
    missingCriteria,
    matchedDealBreakers,
  };
}
