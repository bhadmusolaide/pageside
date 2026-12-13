import type { JobListing } from './jobSearch';

export const JOB_SHORTLIST_KEY = 'sr-job-shortlist';
export const MAX_SAVED_JOB_LISTINGS = 500;
const MAX_VISIBLE_LISTINGS = 500;
const MAX_SCROLL_STEPS = 120;
const SCROLL_WAIT_MS = 120;
const BOTTOM_RETRY_LIMIT = 2;
const MAX_SHADOW_ROOTS = 50;

export interface LinkedInJobListing extends JobListing {
  id: string;
  url: string;
}

export interface SavedJobListing extends LinkedInJobListing {
  savedAt: number;
}

export type LinkedInJobsError = 'unsupported_page' | 'no_results' | 'scan_failed';

export interface LinkedInJobsDiagnostics {
  jobLinks: number;
  jobCards: number;
  visibleCards: number;
  validJobLinks: number;
  uniqueJobLinks: number;
  duplicateJobLinks: number;
  invalidJobLinks: number;
  titles: number;
  companies: number;
  scrollSteps: number;
  scrollMovedSteps: number;
  scrollContainerFound: boolean;
  shadowRoots: number;
  framesScanned: number;
  framesFailed: number;
}

export interface LinkedInJobsResult {
  listings: LinkedInJobListing[];
  error?: LinkedInJobsError;
  diagnostics?: LinkedInJobsDiagnostics;
}

function cleanText(value: string | null | undefined, maxLength: number): string | undefined {
  const cleaned = value?.replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maxLength) : undefined;
}

function isVisible(element: Element): boolean {
  if (element.getClientRects().length === 0) return false;
  if (element.closest('[aria-hidden="true"]')) return false;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return style?.display !== 'none' && style?.visibility !== 'hidden';
}

function textFrom(element: Element | null, maxLength: number): string | undefined {
  return cleanText(element?.textContent, maxLength);
}

function firstText(element: Element, selectors: string, maxLength: number): string | undefined {
  for (const selector of selectors.split(',').map(value => value.trim())) {
    const text = textFrom(element.querySelector(selector), maxLength);
    if (text) return text;
  }
  return undefined;
}

function cardFromAnchor(anchor: HTMLAnchorElement): Element | null {
  return anchor.closest('li') ??
    anchor.closest('[data-occludable-job-id]') ??
    anchor.closest('[data-job-id]') ??
    anchor.closest('[data-chameleon-result-urn]') ??
    anchor.closest('[data-view-name*="job-card"]') ??
    anchor.closest('.job-card-container') ??
    anchor.closest('.scaffold-layout__list-item') ??
    anchor.parentElement;
}

function jobIdFromCard(card: Element): string | undefined {
  const nodes = [card, ...card.querySelectorAll('[data-occludable-job-id], [data-job-id], [data-entity-urn], [data-urn], [data-chameleon-result-urn]')];
  for (const node of nodes) {
    for (const attribute of ['data-occludable-job-id', 'data-job-id', 'data-entity-urn', 'data-urn', 'data-chameleon-result-urn']) {
      const value = node.getAttribute(attribute)?.trim();
      if (!value) continue;
      const urnId = value.match(/(?:jobPosting:|jobs\/view\/)(\d+)/)?.[1];
      if (urnId) return urnId;
      if ((attribute === 'data-occludable-job-id' || attribute === 'data-job-id') && /^\d+$/.test(value)) {
        return value;
      }
    }
  }
  return undefined;
}

function cardTitle(card: Element, anchor: HTMLAnchorElement | null): string {
  const title = cleanText(
    anchor?.textContent || anchor?.getAttribute('aria-label') || anchor?.getAttribute('title'),
    300
  ) ?? firstText(card, [
    '[class*="job-card-list__title"]',
    '[class*="job-card-container__link"]',
    '[class*="job-title"]',
    '[class*="title"]',
    'h3',
    'h2',
    'a[href*="/jobs/view/"]',
    'a',
  ].join(', '), 300);
  return title ?? '';
}

function cardCompany(card: Element): string {
  return firstText(card, [
    '[class*="company-name"]',
    '[class*="entity-lockup__subtitle"]',
    '[class*="job-card-container__company-name"]',
    '[class*="company"]',
    '[class*="subtitle"]',
    'a[href*="/company/"]',
    '[data-test-job-card-company-name]',
  ].join(', '), 200) ?? '';
}

function openShadowRoots(doc: Document): ParentNode[] {
  const roots: ParentNode[] = [doc];
  for (let index = 0; index < roots.length && roots.length <= MAX_SHADOW_ROOTS; index++) {
    const root = roots[index];
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot && !roots.includes(element.shadowRoot)) {
        roots.push(element.shadowRoot);
        if (roots.length > MAX_SHADOW_ROOTS) break;
      }
    }
  }
  return roots;
}

function cardsInRoot(root: ParentNode): Element[] {
  return [
    ...root.querySelectorAll(
      '[data-occludable-job-id], [data-job-id], [data-entity-urn], [data-urn], ' +
      'li.jobs-search-results__list-item, div.job-card-container'
    ),
    ...resultListCards(root),
  ];
}

function resultListCards(root: ParentNode): Element[] {
  return [
    ...root.querySelectorAll(
      '.scaffold-layout__list-container > li, ' +
      '.scaffold-layout__list-container li, ' +
      '.jobs-search-results-list li, ' +
      'ul.jobs-search-results__list > li, ' +
      '.scaffold-layout__list-container [role="listitem"], ' +
      '.jobs-search-results-list [role="listitem"], ' +
      '.scaffold-layout__list-item, ' +
      '[data-view-name="job-card"], ' +
      '[data-view-name*="job-card"], ' +
      '[data-view-name*="job"], ' +
      '[data-chameleon-result-urn]'
    ),
  ];
}

function findResultsScroller(doc: Document, roots: ParentNode[]): HTMLElement | null {
  const selectors = [
    '.scaffold-layout__list',
    '.scaffold-layout__list-container',
    '.jobs-search-results-list',
    '.jobs-search-results__list',
    '.jobs-search-results__list-container',
  ];
  const known = roots.flatMap(root =>
    selectors.flatMap(selector => [...root.querySelectorAll<HTMLElement>(selector)])
  );
  const allElements = roots.flatMap(root => [...root.querySelectorAll<HTMLElement>('*')]);
  const candidates = [...new Set([...known, ...allElements])].filter(element =>
    isVisible(element) &&
    element.clientHeight > 0 &&
    element.scrollHeight > element.clientHeight + 20 &&
    ['auto', 'scroll', 'overlay'].includes(
      element.ownerDocument.defaultView?.getComputedStyle(element).overflowY ?? ''
    ) &&
    element.querySelectorAll(
      'a[href*="/jobs/view/"], .job-card-container__link, [class*="job-card-list__title"], ' +
      '[data-occludable-job-id], [data-job-id], [data-chameleon-result-urn]'
    ).length > 0
  );
  candidates.sort((a, b) => {
    const aCards = a.querySelectorAll(
      'a[href*="/jobs/view/"], .job-card-container__link, [class*="job-card-list__title"], ' +
      '[data-occludable-job-id], [data-job-id], [data-chameleon-result-urn]'
    ).length;
    const bCards = b.querySelectorAll(
      'a[href*="/jobs/view/"], .job-card-container__link, [class*="job-card-list__title"], ' +
      '[data-occludable-job-id], [data-job-id], [data-chameleon-result-urn]'
    ).length;
    if (aCards !== bCards) return bCards - aCards;
    return b.scrollHeight - a.scrollHeight;
  });
  return candidates[0] ?? null;
}

function isJobCardLink(anchor: HTMLAnchorElement): boolean {
  const href = anchor.getAttribute('href') ?? '';
  return /\/jobs\/view\/[^/]+/.test(href) ||
    Boolean(anchor.closest('.job-card-container__link, [class*="job-card-list__title"]'));
}

function normalizeJobUrl(href: string | null, cardId: string | undefined, pageUrl: URL): URL | null {
  if (!href && !cardId) return null;
  const url = new URL(href ?? `/jobs/view/${cardId}/`, pageUrl);
  if (url.protocol !== 'https:' ||
      !isLinkedInHost(url.hostname) ||
      !/^\/jobs\/view\/[^/]+/.test(url.pathname)) return null;
  url.search = '';
  url.hash = '';
  return url;
}

function isLinkedInHost(hostname: string): boolean {
  return hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com');
}

export function readLinkedInJobListings(doc: Document, roots = openShadowRoots(doc)): LinkedInJobsResult {
  const pageUrl = new URL(doc.location.href);
  if (pageUrl.protocol !== 'https:' ||
      !isLinkedInHost(pageUrl.hostname) ||
      !pageUrl.pathname.startsWith('/jobs/')) {
    return { listings: [], error: 'unsupported_page' };
  }

  const candidatesByCard = new Map<Element, HTMLAnchorElement | null>();
  const anchors = roots.flatMap(root => [
    ...root.querySelectorAll<HTMLAnchorElement>(
      'a[href*="/jobs/view/"], .job-card-container__link, [class*="job-card-list__title"]'
    ),
  ]).filter(isJobCardLink);
  for (const anchor of anchors) {
    const card = cardFromAnchor(anchor);
    if (!card) continue;
    const previous = candidatesByCard.get(card);
    if (!previous || (!previous.textContent?.trim() && anchor.textContent?.trim())) {
      candidatesByCard.set(card, anchor);
    }
  }
  const identifiedCards = roots.flatMap(cardsInRoot);
  for (const card of identifiedCards) {
    if (candidatesByCard.has(card)) continue;
    candidatesByCard.set(
      card,
      card.querySelector<HTMLAnchorElement>(
        'a[href*="/jobs/view/"], .job-card-container__link, [class*="job-card-list__title"]'
      )
    );
  }
  const candidates = [...candidatesByCard].map(([card, anchor]) => ({ card, anchor }));

  let visibleCards = 0;
  let validJobLinks = 0;
  let duplicateJobLinks = 0;
  let invalidJobLinks = 0;
  let titlesFound = 0;
  let companiesFound = 0;
  const listings: LinkedInJobListing[] = [];
  const seen = new Set<string>();
  for (const { card, anchor } of candidates) {
    if (!isVisible(card) || (anchor && !isVisible(anchor))) continue;
    visibleCards++;

    const cardId = jobIdFromCard(card);
    const title = cardTitle(card, anchor);
    if (title) titlesFound++;

    const url = normalizeJobUrl(anchor?.getAttribute('href') ?? null, cardId, pageUrl);
    if (!url) {
      invalidJobLinks++;
      continue;
    }
    validJobLinks++;
    const canonicalUrl = url.toString();
    if (seen.has(canonicalUrl)) {
      duplicateJobLinks++;
      continue;
    }

    const company = cardCompany(card);
    if (company) companiesFound++;

    const location = firstText(
      card,
      '[class*="metadata-item"], [class*="location"], [class*="entity-lockup__caption"], [data-test-job-card-location]',
      300
    );
    const description = firstText(
      card,
      '[class*="description"], [data-test-job-card-description]',
      4000
    );
    const id = url.pathname.match(/^\/jobs\/view\/([^/]+)/)?.[1] ?? cardId;
    if (!id) continue;

    seen.add(canonicalUrl);
    listings.push({
      id,
      url: canonicalUrl,
      title,
      company,
      location,
      description,
    });
    if (listings.length >= MAX_VISIBLE_LISTINGS) break;
  }

  const diagnostics = {
    jobLinks: anchors.length,
    jobCards: candidates.length,
    visibleCards,
    validJobLinks,
    uniqueJobLinks: seen.size,
    duplicateJobLinks,
    invalidJobLinks,
    titles: titlesFound,
    companies: companiesFound,
    scrollSteps: 0,
    scrollMovedSteps: 0,
    scrollContainerFound: false,
    shadowRoots: Math.max(0, roots.length - 1),
    framesScanned: 1,
    framesFailed: 0,
  };

  return listings.length > 0
    ? { listings, diagnostics }
    : {
        listings: [],
        error: 'no_results',
        diagnostics,
      };
}

export async function collectLinkedInJobListings(
  doc: Document,
  options: {
    wait?: (milliseconds: number) => Promise<void>;
    scrollContainer?: HTMLElement | null;
  } = {}
): Promise<LinkedInJobsResult> {
  const roots = openShadowRoots(doc);
  const initial = readLinkedInJobListings(doc, roots);
  if (initial.error === 'unsupported_page') return initial;

  const wait = options.wait ?? (milliseconds =>
    new Promise<void>(resolve => setTimeout(resolve, milliseconds))
  );
  const scroller = options.scrollContainer === undefined
    ? findResultsScroller(doc, roots)
    : options.scrollContainer;
  const originalScrollTop = scroller?.scrollTop ?? 0;
  const listings = new Map(initial.listings.map(listing => [listing.url, listing]));
  let diagnostics = initial.diagnostics ?? {
    jobLinks: initial.listings.length,
    jobCards: initial.listings.length,
    visibleCards: initial.listings.length,
    validJobLinks: initial.listings.length,
    uniqueJobLinks: initial.listings.length,
    duplicateJobLinks: 0,
    invalidJobLinks: 0,
    titles: initial.listings.filter(listing => listing.title).length,
    companies: initial.listings.filter(listing => listing.company).length,
    scrollSteps: 0,
    scrollMovedSteps: 0,
    scrollContainerFound: false,
    shadowRoots: Math.max(0, roots.length - 1),
    framesScanned: 1,
    framesFailed: 0,
  };
  let scrollSteps = 0;
  let scrollMovedSteps = 0;
  let bottomRetries = 0;

  const mergeBatchDiagnostics = (batch: LinkedInJobsDiagnostics | undefined) => {
    if (!batch) return;
    diagnostics = {
      ...diagnostics,
      jobLinks: Math.max(diagnostics.jobLinks, batch.jobLinks),
      jobCards: Math.max(diagnostics.jobCards, batch.jobCards),
      visibleCards: Math.max(diagnostics.visibleCards, batch.visibleCards),
      validJobLinks: Math.max(diagnostics.validJobLinks, batch.validJobLinks),
      uniqueJobLinks: Math.max(diagnostics.uniqueJobLinks, batch.uniqueJobLinks),
      duplicateJobLinks: Math.max(diagnostics.duplicateJobLinks, batch.duplicateJobLinks),
      invalidJobLinks: Math.max(diagnostics.invalidJobLinks, batch.invalidJobLinks),
      titles: Math.max(diagnostics.titles, batch.titles),
      companies: Math.max(diagnostics.companies, batch.companies),
      shadowRoots: Math.max(diagnostics.shadowRoots, batch.shadowRoots),
    };
  };

  try {
    while (scroller && listings.size < MAX_VISIBLE_LISTINGS && scrollSteps < MAX_SCROLL_STEPS) {
      const previousTop = scroller.scrollTop;
      const previousHeight = scroller.scrollHeight;
      const maxTop = Math.max(0, previousHeight - scroller.clientHeight);

      if (previousTop >= maxTop - 2) {
        await wait(SCROLL_WAIT_MS);
        scrollSteps++;
        const batch = readLinkedInJobListings(doc, roots);
        const previousCount = listings.size;
        for (const listing of batch.listings) listings.set(listing.url, listing);
        mergeBatchDiagnostics(batch.diagnostics);
        if (listings.size > previousCount || scroller.scrollHeight > previousHeight) {
          bottomRetries = 0;
          continue;
        }
        bottomRetries++;
        if (bottomRetries >= BOTTOM_RETRY_LIMIT) break;
        continue;
      }

      scroller.scrollTop = Math.min(maxTop, previousTop + Math.max(160, Math.floor(scroller.clientHeight * 0.8)));
      if (scroller.scrollTop <= previousTop) break;
      scrollMovedSteps++;
      scrollSteps++;
      await wait(SCROLL_WAIT_MS);

      const batch = readLinkedInJobListings(doc, roots);
      for (const listing of batch.listings) listings.set(listing.url, listing);
      mergeBatchDiagnostics(batch.diagnostics);
    }
  } finally {
    if (scroller) scroller.scrollTop = originalScrollTop;
  }

  const allListings = [...listings.values()].slice(0, MAX_VISIBLE_LISTINGS);
  return {
    listings: allListings,
    error: allListings.length === 0 ? 'no_results' : undefined,
    diagnostics: {
      ...diagnostics,
      jobLinks: Math.max(diagnostics.jobLinks, allListings.length),
      jobCards: Math.max(diagnostics.jobCards, allListings.length),
      visibleCards: Math.max(diagnostics.visibleCards, allListings.length),
      uniqueJobLinks: Math.max(diagnostics.uniqueJobLinks, allListings.length),
      scrollSteps,
      scrollMovedSteps,
      scrollContainerFound: Boolean(scroller),
      shadowRoots: Math.max(0, roots.length - 1),
      framesScanned: 1,
      framesFailed: 0,
    },
  };
}

export function isSavedJobListing(value: unknown): value is SavedJobListing {
  if (!value || typeof value !== 'object') return false;
  const listing = value as Partial<SavedJobListing>;
  if (typeof listing.url !== 'string') return false;
  let url: URL;
  try {
    url = new URL(listing.url);
  } catch {
    return false;
  }
  return url.protocol === 'https:' &&
    isLinkedInHost(url.hostname) &&
    /^\/jobs\/view\/[^/]+/.test(url.pathname) &&
    typeof listing.id === 'string' &&
    typeof listing.title === 'string' &&
    typeof listing.company === 'string' &&
    listing.title.length <= 300 &&
    listing.company.length <= 200 &&
    (listing.location === undefined || typeof listing.location === 'string') &&
    (listing.location === undefined || listing.location.length <= 300) &&
    (listing.description === undefined || typeof listing.description === 'string') &&
    (listing.description === undefined || listing.description.length <= 4000) &&
    Number.isFinite(listing.savedAt);
}
