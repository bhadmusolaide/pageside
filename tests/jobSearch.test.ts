import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_JOB_SEARCH_PROFILE,
  evaluateJobFit,
  parseJobCriteria,
  type JobListing,
  type JobSearchProfile,
} from '../src/lib/jobSearch.ts';

const listing: JobListing = {
  title: 'Business Operations Manager',
  company: 'Example Co',
  location: 'Berlin, Germany',
  description: 'Lead operations for a distributed team. German language is not required.',
};

const profile: JobSearchProfile = {
  roleKeywords: ['Business Operations', 'Operations Manager'],
  locations: ['Berlin', 'Amsterdam'],
  mustHave: ['operations', 'distributed team'],
  dealBreakers: [],
  preferences: ['Series B'],
};

test('criteria input splits, trims, and deduplicates phrases', () => {
  assert.deepEqual(parseJobCriteria(' Berlin\nBerlin, Amsterdam; Remote '), [
    'Berlin',
    'Amsterdam',
    'Remote',
  ]);
});

test('a complete match scores all weighted criteria and reports evidence confidence separately', () => {
  const result = evaluateJobFit(
    { ...listing, description: `${listing.description} Series B` },
    profile
  );
  assert.equal(result.score, 100);
  assert.equal(result.confidenceScore, 100);
  assert.equal(result.confidence, 'high');
  assert.deepEqual(result.missingCriteria.map(item => item.value), ['Amsterdam']);
  assert.equal(result.matchedCriteria.length, 6);
});

test('role and location criteria are alternatives, while must-haves and preferences are scored individually', () => {
  const result = evaluateJobFit(listing, {
    ...profile,
    roleKeywords: ['Business Operations', 'HR Manager'],
    locations: ['Berlin', 'London'],
    mustHave: ['operations', 'people management'],
    preferences: [],
  });
  assert.equal(result.score, 86);
  assert.deepEqual(result.missingCriteria.map(item => item.value), [
    'HR Manager',
    'London',
    'people management',
  ]);
});

test('a matched deal-breaker overrides positive matches', () => {
  const result = evaluateJobFit(listing, {
    ...profile,
    dealBreakers: ['German language'],
  });
  assert.equal(result.score, 0);
  assert.deepEqual(result.matchedDealBreakers, ['German language']);
});

test('confidence reflects listing evidence rather than fit or hiring likelihood', () => {
  const result = evaluateJobFit(
    { title: listing.title, company: listing.company },
    { ...DEFAULT_JOB_SEARCH_PROFILE, roleKeywords: ['Business Operations'] }
  );
  assert.equal(result.score, 100);
  assert.equal(result.confidenceScore, 35);
  assert.equal(result.confidence, 'low');
});

test('an empty profile has no fit score', () => {
  const result = evaluateJobFit(listing, DEFAULT_JOB_SEARCH_PROFILE);
  assert.equal(result.score, null);
});

test('deal-breakers alone do not imply a positive fit score', () => {
  const result = evaluateJobFit(listing, {
    ...DEFAULT_JOB_SEARCH_PROFILE,
    dealBreakers: ['night shift'],
  });
  assert.equal(result.score, null);
});

test('phrase matching ignores case and diacritics without matching partial words', () => {
  const result = evaluateJobFit(
    { ...listing, location: 'Munich' },
    { ...DEFAULT_JOB_SEARCH_PROFILE, locations: ['München'], roleKeywords: ['Operation'] }
  );
  assert.equal(result.score, 0);
  assert.deepEqual(result.missingCriteria.map(item => item.value), ['Operation', 'München']);
});
