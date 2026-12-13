import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectLinkedInJobListings,
  isSavedJobListing,
  readLinkedInJobListings,
  type LinkedInJobsResult,
} from '../src/lib/linkedinJobs.ts';

interface FixtureNode {
  textContent: string;
  getAttribute(name: string): string | null;
  getClientRects(): unknown[];
  closest(selector: string): FixtureNode | null;
  querySelector(selector: string): FixtureNode | null;
  querySelectorAll(selector: string): FixtureNode[];
  parentElement: FixtureNode | null;
  shadowRoot?: FixtureNode;
  ownerDocument: { defaultView: { getComputedStyle: () => { display: string; visibility: string } } };
}

function node(
  textContent: string,
  attributes: Record<string, string> = {},
  selectors: Record<string, FixtureNode> = {},
  parentElement: FixtureNode | null = null
): FixtureNode {
  return {
    textContent,
    parentElement,
    ownerDocument: { defaultView: { getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) } },
    getAttribute: name => attributes[name] ?? null,
    getClientRects: () => [{}],
    closest: selector => selector === 'li' ? parentElement : null,
    querySelector: selector => {
      const key = selector.split(',').find(part => selectors[part.trim()])?.trim();
      return key ? selectors[key] : null;
    },
    querySelectorAll: () => [],
  };
}

function linkedInDocument(
  anchors: FixtureNode[],
  href = 'https://www.linkedin.com/jobs/search/?keywords=operations',
  cards: FixtureNode[] = []
) {
  return {
    location: { href },
    querySelectorAll: (selector: string) => selector.includes('a[href*="/jobs/view/"]')
      ? anchors
      : selector.includes('data-occludable-job-id') || selector.includes('.scaffold-layout__list-container')
        ? cards
        : [],
  } as unknown as Document;
}

function listingCard(id: string, title: string, company: string, location: string, hrefExtra = ''): FixtureNode {
  const companyNode = node(company);
  const locationNode = node(location);
  const card = node('', {}, {
    '[class*="company-name"]': companyNode,
    '[class*="metadata-item"]': locationNode,
  });
  return node(title, { href: `/jobs/view/${id}/?trackingId=${hrefExtra || 'tracking'}` }, {}, card);
}

test('reads visible LinkedIn job cards and normalizes listing data locally', () => {
  const anchors = [
    listingCard('123', 'Business Operations Manager', 'Example Co', 'Berlin, Germany'),
    listingCard('456', 'HR Manager', 'Another Co', 'Remote'),
  ];
  const result = readLinkedInJobListings(linkedInDocument(anchors));
  assert.equal(result.error, undefined);
  assert.deepEqual(result.listings.map(({ id, title, company, location, url }) => ({
    id,
    title,
    company,
    location,
    url,
  })), [
    {
      id: '123',
      title: 'Business Operations Manager',
      company: 'Example Co',
      location: 'Berlin, Germany',
      url: 'https://www.linkedin.com/jobs/view/123/',
    },
    {
      id: '456',
      title: 'HR Manager',
      company: 'Another Co',
      location: 'Remote',
      url: 'https://www.linkedin.com/jobs/view/456/',
    },
  ]);
});

test('collects and deduplicates all job cards in a populated results list', () => {
  const anchors = Array.from({ length: 99 }, (_, index) =>
    listingCard(String(1000 + index), `Operations role ${index + 1}`, `Company ${index + 1}`, 'Berlin')
  );
  const result = readLinkedInJobListings(linkedInDocument(anchors));
  assert.equal(result.listings.length, 99);
  assert.equal(new Set(result.listings.map(listing => listing.url)).size, 99);
  assert.equal(result.listings[0].title, 'Operations role 1');
  assert.equal(result.listings[98].title, 'Operations role 99');
});

test('collects cards from the search-results list when title links are not standard anchors', () => {
  const cards = [
    node('', { 'data-occludable-job-id': 'urn:li:jobPosting:801' }, {
      '[class*="job-card-list__title"]': node('Operations Manager'),
      '[class*="company-name"]': node('Acme'),
      '[class*="location"]': node('Berlin'),
    }),
    node('', { 'data-occludable-job-id': 'urn:li:jobPosting:802' }, {
      '[class*="job-card-list__title"]': node('People Operations Lead'),
      '[class*="company-name"]': node('Example'),
      '[class*="location"]': node('Remote'),
    }),
  ];
  const result = readLinkedInJobListings(linkedInDocument([], undefined, cards));
  assert.deepEqual(result.listings.map(listing => listing.id), ['801', '802']);
});

test('pierces open shadow roots while collecting cards', () => {
  const anchor = listingCard('811', 'Operations Director', 'Shadow Co', 'Remote');
  const shadowRoot = node('');
  shadowRoot.querySelectorAll = selector =>
    selector.includes('a[href*="/jobs/view/"]') ? [anchor] : [];
  const host = node('');
  host.shadowRoot = shadowRoot;
  const doc = {
    location: { href: 'https://www.linkedin.com/jobs/search/?keywords=operations' },
    querySelectorAll: (selector: string) => selector === '*' ? [host] : [],
  } as unknown as Document;

  const result = readLinkedInJobListings(doc);
  assert.equal(result.listings.length, 1);
  assert.equal(result.listings[0].title, 'Operations Director');
});

test('scrolls the results list in bounded steps, deduplicates batches, and restores its position', async () => {
  let currentBatch = 0;
  let scrollTop = 0;
  const scroller = {
    clientHeight: 100,
    scrollHeight: 400,
    get scrollTop() { return scrollTop; },
    set scrollTop(value: number) {
      scrollTop = value;
      currentBatch = value >= 240 ? 2 : value > 0 ? 1 : 0;
    },
  } as unknown as HTMLElement;
  const batches = [
    [listingCard('901', 'Operations Analyst', 'One Co', 'Berlin')],
    [
      listingCard('901', 'Operations Analyst', 'One Co', 'Berlin'),
      listingCard('902', 'Operations Manager', 'Two Co', 'Berlin'),
    ],
    [
      listingCard('902', 'Operations Manager', 'Two Co', 'Berlin'),
      listingCard('903', 'Business Operations Lead', 'Three Co', 'Remote'),
    ],
  ];
  const doc = {
    location: { href: 'https://www.linkedin.com/jobs/search/?keywords=operations' },
    querySelectorAll: (selector: string) => selector.includes('a[href*="/jobs/view/"]')
      ? batches[currentBatch]
      : [],
  } as unknown as Document;

  const result = await collectLinkedInJobListings(doc, {
    scrollContainer: scroller,
    wait: async () => {},
  });
  assert.deepEqual(result.listings.map(listing => listing.id), ['901', '902', '903']);
  assert.equal(result.diagnostics?.scrollSteps, 4);
  assert.equal(scroller.scrollTop, 0);
});

test('ignores hidden cards, duplicates, and non-LinkedIn links', () => {
  const hidden = listingCard('hidden', 'Hidden role', 'Example Co', 'Berlin');
  hidden.getClientRects = () => [];
  const duplicate = listingCard('123', 'Duplicate role', 'Example Co', 'Berlin');
  const external = listingCard('789', 'External role', 'Example Co', 'Berlin');
  external.getAttribute = name => name === 'href' ? 'https://example.com/jobs/view/789' : null;

  const result = readLinkedInJobListings(linkedInDocument([
    listingCard('123', 'Business Operations Manager', 'Example Co', 'Berlin'),
    hidden,
    duplicate,
    external,
  ]));
  assert.equal(result.listings.length, 1);
  assert.equal(result.listings[0].id, '123');
});

test('reports repeated and invalid job links separately from extracted listings', () => {
  const external = listingCard('789', 'External role', 'Example Co', 'Berlin');
  external.getAttribute = name => name === 'href' ? 'https://example.com/jobs/view/789' : null;
  const result = readLinkedInJobListings(linkedInDocument([
    listingCard('123', 'Operations Manager', 'Example Co', 'Berlin'),
    listingCard('123', 'Operations Manager', 'Example Co', 'Berlin'),
    external,
  ]));

  assert.equal(result.listings.length, 1);
  assert.equal(result.diagnostics?.jobLinks, 3);
  assert.equal(result.diagnostics?.validJobLinks, 2);
  assert.equal(result.diagnostics?.uniqueJobLinks, 1);
  assert.equal(result.diagnostics?.duplicateJobLinks, 1);
  assert.equal(result.diagnostics?.invalidJobLinks, 1);
});

test('falls back to visible LinkedIn cards with a job ID but no job-view anchor', () => {
  const fallbackCard = node('', { 'data-occludable-job-id': 'urn:li:jobPosting:987' }, {
    '[class*="title"]': node('Operations Lead'),
    '[class*="company-name"]': node('Example Co'),
    '[class*="metadata-item"]': node('Remote'),
  });
  const result = readLinkedInJobListings(linkedInDocument([], undefined, [fallbackCard]));
  assert.equal(result.listings.length, 1);
  assert.equal(result.listings[0].id, '987');
  assert.equal(result.listings[0].url, 'https://www.linkedin.com/jobs/view/987/');
  assert.equal(result.listings[0].title, 'Operations Lead');
});

test('keeps a valid job link when LinkedIn omits title or company text', () => {
  const result = readLinkedInJobListings(
    linkedInDocument([listingCard('654', '', '', '')])
  );
  assert.equal(result.listings.length, 1);
  assert.equal(result.listings[0].title, '');
  assert.equal(result.listings[0].company, '');
});

test('returns an actionable adapter result for unsupported pages and empty results', () => {
  const unsupported = readLinkedInJobListings(linkedInDocument([], 'https://example.com/jobs/search/'));
  const empty = readLinkedInJobListings(linkedInDocument([]));
  assert.deepEqual(unsupported, { listings: [], error: 'unsupported_page' });
  assert.deepEqual(empty, {
    listings: [],
    error: 'no_results',
    diagnostics: {
      jobLinks: 0,
      jobCards: 0,
      visibleCards: 0,
      validJobLinks: 0,
      uniqueJobLinks: 0,
      duplicateJobLinks: 0,
      invalidJobLinks: 0,
      titles: 0,
      companies: 0,
      scrollSteps: 0,
      scrollMovedSteps: 0,
      scrollContainerFound: false,
      shadowRoots: 0,
      framesScanned: 1,
      framesFailed: 0,
    },
  });
});

test('validates locally saved listings before restoring them', () => {
  const valid = {
    id: '123',
    url: 'https://www.linkedin.com/jobs/view/123/',
    title: 'Operations Manager',
    company: 'Example Co',
    savedAt: Date.now(),
  };
  assert.equal(isSavedJobListing(valid), true);
  assert.equal(isSavedJobListing({ ...valid, savedAt: NaN }), false);
  assert.equal(isSavedJobListing({ ...valid, url: 'javascript:alert(1)' }), false);
  assert.equal(isSavedJobListing('not a listing'), false);
});

test('result type remains explicit for empty and populated responses', () => {
  const result: LinkedInJobsResult = readLinkedInJobListings(linkedInDocument([]));
  assert.deepEqual(result.listings, []);
});
