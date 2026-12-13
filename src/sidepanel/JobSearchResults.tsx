import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { evaluateJobFit, isJobSearchProfile, JOB_SEARCH_PROFILE_KEY, type JobFitEvaluation, type JobSearchProfile } from '../lib/jobSearch';
import {
  isSavedJobListing,
  JOB_SHORTLIST_KEY,
  MAX_SAVED_JOB_LISTINGS,
  type LinkedInJobListing,
  type SavedJobListing,
} from '../lib/linkedinJobs';
import type { ContentResponse } from '../lib/messaging';
import { getUiLocale, subscribeLocale, t } from '../lib/i18n';

interface ScoredListing extends LinkedInJobListing {
  fit: JobFitEvaluation;
}

function isLinkedInJobsPage(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const linkedInHost = url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com');
    return linkedInHost && url.pathname.startsWith('/jobs/');
  } catch {
    return false;
  }
}

export function JobSearchResults({
  active,
  needsEnable,
  enabling,
  onEnable,
  onOpenProfile,
}: {
  active: boolean;
  needsEnable: boolean;
  enabling: boolean;
  onEnable: () => void;
  onOpenProfile: () => void;
}) {
  useSyncExternalStore(subscribeLocale, getUiLocale, getUiLocale);
  const [profile, setProfile] = useState<JobSearchProfile | null>(null);
  const [saved, setSaved] = useState<SavedJobListing[]>([]);
  const [listings, setListings] = useState<ScoredListing[]>([]);
  const [savedView, setSavedView] = useState(false);
  const [isLinkedInJobsPageActive, setIsLinkedInJobsPageActive] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [localDataReady, setLocalDataReady] = useState(false);
  const [loadingResults, setLoadingResults] = useState(false);
  const [savingUrl, setSavingUrl] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ listing: SavedJobListing; previous: SavedJobListing[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadLocalData = useCallback(async () => {
    try {
      const data = await chrome.storage.local.get([JOB_SEARCH_PROFILE_KEY, JOB_SHORTLIST_KEY]);
      const storedProfile = data[JOB_SEARCH_PROFILE_KEY];
      if (storedProfile !== undefined && !isJobSearchProfile(storedProfile)) {
        throw new Error(t('jobs.invalidProfile'));
      }
      const rawSaved = data[JOB_SHORTLIST_KEY];
      if (rawSaved !== undefined && (!Array.isArray(rawSaved) || !rawSaved.every(isSavedJobListing))) {
        throw new Error(t('jobs.invalidShortlist'));
      }
      setProfile((storedProfile as JobSearchProfile | undefined) ?? null);
      setSaved((rawSaved as SavedJobListing[] | undefined) ?? []);
      setLocalDataReady(true);
      setLoadingProfile(false);
    } catch (loadError) {
      setLocalDataReady(false);
      setError(t('jobs.storageError', { error: (loadError as Error).message }));
      setLoadingProfile(false);
    }
  }, []);

  useEffect(() => {
    void loadLocalData();
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && (changes[JOB_SEARCH_PROFILE_KEY] || changes[JOB_SHORTLIST_KEY])) {
        void loadLocalData();
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [loadLocalData]);

  useEffect(() => {
    if (!active) return;
    const updateActivePage = () => {
      void chrome.tabs.query({ active: true, lastFocusedWindow: true })
        .then(tabs => setIsLinkedInJobsPageActive(isLinkedInJobsPage(tabs[0]?.url ?? '')))
        .catch(() => {
          setIsLinkedInJobsPageActive(false);
          setError(t('jobs.activeTabUnavailable'));
        });
    };
    const onUpdated = (_tabId: number, changeInfo: { url?: string; status?: string }) => {
      if (changeInfo.url || changeInfo.status === 'complete') updateActivePage();
    };
    updateActivePage();
    chrome.tabs.onActivated.addListener(updateActivePage);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(updateActivePage);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [active]);

  const configured = Boolean(profile && Object.values(profile).some(criteria => criteria.length > 0));
  const scoredSaved = useMemo(
    () => saved.map(listing => ({ ...listing, fit: evaluateJobFit(listing, profile ?? {
      roleKeywords: [],
      locations: [],
      mustHave: [],
      dealBreakers: [],
      preferences: [],
    }) })),
    [saved, profile]
  );
  const rankedListings = useMemo(
    () => [...listings].sort((a, b) => (b.fit.score ?? -1) - (a.fit.score ?? -1)),
    [listings]
  );
  const savedUrls = useMemo(() => new Set(saved.map(listing => listing.url)), [saved]);

  async function reviewListings(): Promise<void> {
    setLoadingResults(true);
    setError(null);
    setNotice(null);
    try {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const tab = tabs[0];
      if (tab?.id === undefined || !tab.url) {
        throw new Error(t('jobs.activeTabUnavailable'));
      }
      const url = new URL(tab.url);
      if (!isLinkedInJobsPage(url.toString())) {
        setIsLinkedInJobsPageActive(false);
        throw new Error(t('jobs.openLinkedIn'));
      }
      setIsLinkedInJobsPageActive(true);

      let frameIds: number[];
      try {
        const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
        frameIds = (frames ?? [])
          .map(frame => frame.frameId)
          .filter((frameId): frameId is number => typeof frameId === 'number');
      } catch (frameError) {
        throw new Error(t('jobs.frameDiscoveryError', { error: (frameError as Error).message }));
      }
      if (frameIds.length === 0) frameIds = [0];

      const responses = await Promise.all(frameIds.map(async frameId => {
        try {
          return await chrome.tabs.sendMessage(
            tab.id!,
            { type: 'get_linkedin_jobs' },
            { frameId }
          ) as ContentResponse | undefined;
        } catch {
          return undefined;
        }
      }));
      const jobResponses = responses.filter(
        (response): response is Extract<ContentResponse, { type: 'linkedin_jobs' }> =>
          response?.type === 'linkedin_jobs'
      );
      if (jobResponses.length === 0) {
        throw new Error(t('jobs.noContentScript'));
      }
      if (jobResponses.every(response => response.error === 'unsupported_page')) {
        throw new Error(t('jobs.openSearchResults'));
      }
      if (jobResponses.every(response => response.error === 'scan_failed')) {
        throw new Error(t('jobs.scanFailed'));
      }

      const listingsByUrl = new Map(
        jobResponses.flatMap(response => response.listings).map(listing => [listing.url, listing])
      );
      const collectedListings = [...listingsByUrl.values()];
      const diagnostics = jobResponses.reduce((total, response) => ({
        jobLinks: total.jobLinks + (response.diagnostics?.jobLinks ?? 0),
        jobCards: total.jobCards + (response.diagnostics?.jobCards ?? 0),
        visibleCards: total.visibleCards + (response.diagnostics?.visibleCards ?? 0),
        validJobLinks: total.validJobLinks + (response.diagnostics?.validJobLinks ?? 0),
        uniqueJobLinks: total.uniqueJobLinks + (response.diagnostics?.uniqueJobLinks ?? 0),
        duplicateJobLinks: total.duplicateJobLinks + (response.diagnostics?.duplicateJobLinks ?? 0),
        invalidJobLinks: total.invalidJobLinks + (response.diagnostics?.invalidJobLinks ?? 0),
        titles: total.titles + (response.diagnostics?.titles ?? 0),
        companies: total.companies + (response.diagnostics?.companies ?? 0),
        scrollSteps: total.scrollSteps + (response.diagnostics?.scrollSteps ?? 0),
        scrollMovedSteps: total.scrollMovedSteps + (response.diagnostics?.scrollMovedSteps ?? 0),
        scrollContainerFound: total.scrollContainerFound || (response.diagnostics?.scrollContainerFound ?? false),
        shadowRoots: total.shadowRoots + (response.diagnostics?.shadowRoots ?? 0),
        framesScanned: total.framesScanned,
        framesFailed: total.framesFailed,
      }), {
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
        framesScanned: 0,
        framesFailed: 0,
      });
      diagnostics.framesScanned = jobResponses.filter(response => response.error !== 'unsupported_page').length;
      diagnostics.framesFailed = frameIds.length - jobResponses.length;

      if (collectedListings.length === 0) {
        setListings([]);
        setError(t('jobs.noListings', {
          links: diagnostics.jobLinks,
          cards: diagnostics.jobCards,
          visible: diagnostics.visibleCards,
          valid: diagnostics.validJobLinks,
          unique: diagnostics.uniqueJobLinks,
          duplicates: diagnostics.duplicateJobLinks,
          invalid: diagnostics.invalidJobLinks,
          titles: diagnostics.titles,
          companies: diagnostics.companies,
          frames: diagnostics.framesScanned,
          failedFrames: diagnostics.framesFailed,
          shadows: diagnostics.shadowRoots,
        }));
        return;
      }
      const scoringProfile = profile ?? {
        roleKeywords: [],
        locations: [],
        mustHave: [],
        dealBreakers: [],
        preferences: [],
      };
      const scored = collectedListings.map(listing => ({
        ...listing,
        fit: evaluateJobFit(listing, scoringProfile),
      }));
      setListings(scored);
      setNotice(t('jobs.reviewedCount', {
        count: scored.length,
        steps: diagnostics.scrollSteps,
        moved: diagnostics.scrollMovedSteps,
        scroller: diagnostics.scrollContainerFound ? t('jobs.scrollFound') : t('jobs.scrollMissing'),
        frames: diagnostics.framesScanned,
        failedFrames: diagnostics.framesFailed,
        links: diagnostics.jobLinks,
        cards: diagnostics.jobCards,
        valid: diagnostics.validJobLinks,
        unique: diagnostics.uniqueJobLinks,
        duplicates: diagnostics.duplicateJobLinks,
        invalid: diagnostics.invalidJobLinks,
        shadows: diagnostics.shadowRoots,
      }));
    } catch (scanError) {
      setError((scanError as Error).message);
    } finally {
      setLoadingResults(false);
    }
  }

  async function saveListing(listing: LinkedInJobListing): Promise<void> {
    if (!localDataReady) {
      setError(t('jobs.storageUnavailable'));
      return;
    }
    setSavingUrl(listing.url);
    setError(null);
    setNotice(null);
    try {
      if (savedUrls.has(listing.url)) return;
      if (saved.length >= MAX_SAVED_JOB_LISTINGS) {
        throw new Error(t('jobs.shortlistLimit', { count: MAX_SAVED_JOB_LISTINGS }));
      }
      const savedListing: SavedJobListing = { ...listing, savedAt: Date.now() };
      const next = [savedListing, ...saved];
      await chrome.storage.local.set({ [JOB_SHORTLIST_KEY]: next });
      setSaved(next);
      setRemoved(null);
      setNotice(t('jobs.saved'));
    } catch (saveError) {
      setError(t('jobs.saveError', { error: (saveError as Error).message }));
    } finally {
      setSavingUrl(null);
    }
  }

  async function removeListing(listing: SavedJobListing): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      const next = saved.filter(item => item.url !== listing.url);
      await chrome.storage.local.set({ [JOB_SHORTLIST_KEY]: next });
      setSaved(next);
      setRemoved({ listing, previous: saved });
      setNotice(t('jobs.removed'));
    } catch (removeError) {
      setError(t('jobs.saveError', { error: (removeError as Error).message }));
    }
  }

  async function undoRemove(): Promise<void> {
    if (!removed) return;
    setError(null);
    try {
      await chrome.storage.local.set({ [JOB_SHORTLIST_KEY]: removed.previous });
      setSaved(removed.previous);
      setRemoved(null);
      setNotice(t('jobs.removeUndone'));
    } catch (undoError) {
      setError(t('jobs.saveError', { error: (undoError as Error).message }));
    }
  }

  return (
    <section className="flex-1 min-h-0 flex flex-col" aria-label={t('jobs.title')}>
      <div className="px-3 py-2 border-b border-gray-200 bg-white">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-gray-900">{t('jobs.title')}</h2>
          <div className="flex rounded bg-gray-100 p-0.5" role="group" aria-label={t('jobs.listViews')}>
            <button
              type="button"
              className={`px-2.5 py-1.5 min-h-9 text-xs font-medium rounded ${!savedView ? 'bg-white shadow-sm text-gray-900' : 'text-gray-700'}`}
              aria-pressed={!savedView}
              onClick={() => setSavedView(false)}
            >
              {t('jobs.results')}
            </button>
            <button
              type="button"
              className={`px-2.5 py-1.5 min-h-9 text-xs font-medium rounded ${savedView ? 'bg-white shadow-sm text-gray-900' : 'text-gray-700'}`}
              aria-pressed={savedView}
              onClick={() => setSavedView(true)}
            >
              {t('jobs.shortlist')} ({saved.length})
            </button>
          </div>
        </div>
        <p className="mt-1 text-xs text-gray-600">{t('jobs.scope')}</p>
        {needsEnable && isLinkedInJobsPageActive && (
          <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-2" role="status">
            <p className="text-xs text-amber-900">{t('jobs.enablePrompt')}</p>
            <button
              type="button"
              className="mt-2 min-h-10 rounded bg-amber-700 px-3 py-2 text-sm font-medium text-white hover:bg-amber-800"
              disabled={enabling}
              onClick={onEnable}
            >
              {enabling ? t('panel.enabling') : t('panel.enable')}
            </button>
          </div>
        )}
        {!loadingProfile && !configured && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50 p-2">
            <p className="text-xs text-blue-900">{t('jobs.profilePrompt')}</p>
            <button
              type="button"
              className="min-h-10 shrink-0 rounded border border-blue-500 bg-white px-2.5 py-2 text-xs font-medium text-blue-900"
              onClick={onOpenProfile}
            >
              {t('jobs.setProfile')}
            </button>
          </div>
        )}
        {!loadingProfile && configured && (
          <p className="mt-1 text-xs text-gray-600">{t('jobs.criteriaActive')}</p>
        )}
        <p className="mt-1 text-xs text-gray-600">{t('jobs.scoreCaveat')}</p>
        {!savedView && (
          <button
            type="button"
            className="mt-2 w-full min-h-11 rounded bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={loadingResults || loadingProfile || needsEnable || !localDataReady || !isLinkedInJobsPageActive}
            onClick={() => void reviewListings()}
          >
            {loadingResults ? t('jobs.reviewing') : t('jobs.review')}
          </button>
        )}
      </div>

      {(error || notice) && (
        <div
          className={`mx-3 mt-2 rounded border px-3 py-2 text-sm ${error ? 'border-red-300 bg-red-50 text-red-800' : 'border-green-300 bg-green-50 text-green-800'}`}
          role={error ? 'alert' : 'status'}
        >
          {error || notice}
          {removed && !error && (
            <button type="button" className="ml-2 font-semibold underline" onClick={() => void undoRemove()}>
              {t('jobs.undo')}
            </button>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-2">
        {savedView ? (
          scoredSaved.length === 0 ? (
            <p className="rounded border border-gray-200 bg-white p-3 text-sm text-gray-600">{t('jobs.emptyShortlist')}</p>
          ) : scoredSaved.map(listing => (
            <ListingCard
              key={listing.url}
              listing={listing}
              fit={listing.fit}
              saved
              disabled={false}
              onSave={() => {}}
              onRemove={() => void removeListing(listing)}
            />
          ))
        ) : !isLinkedInJobsPageActive ? (
          <p className="rounded border border-gray-200 bg-white p-3 text-sm text-gray-700">{t('jobs.openLinkedIn')}</p>
        ) : rankedListings.length === 0 && !loadingResults && !error ? (
          <p className="rounded border border-gray-200 bg-white p-3 text-sm text-gray-600">{t('jobs.emptyResults')}</p>
        ) : rankedListings.map(listing => (
          <ListingCard
            key={listing.url}
            listing={listing}
            fit={listing.fit}
            saved={savedUrls.has(listing.url)}
            disabled={savingUrl === listing.url || savedUrls.has(listing.url)}
            onSave={() => void saveListing(listing)}
            onRemove={() => {}}
          />
        ))}
      </div>
    </section>
  );
}

function ListingCard({
  listing,
  fit,
  saved,
  disabled,
  onSave,
  onRemove,
}: {
  listing: LinkedInJobListing;
  fit: JobFitEvaluation;
  saved: boolean;
  disabled: boolean;
  onSave: () => void;
  onRemove: () => void;
}) {
  const matched = fit.matchedCriteria.map(criterion => criterion.value);
  const missing = fit.missingCriteria.map(criterion => criterion.value);
  return (
    <article className="rounded border border-gray-200 bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <a
            className="text-sm font-semibold text-blue-800 underline underline-offset-2 break-words"
            href={listing.url}
            target="_blank"
            rel="noreferrer"
          >
            {listing.title || t('jobs.titleNotShown')}
          </a>
          <p className="mt-0.5 text-sm text-gray-800">{listing.company || t('jobs.companyNotShown')}</p>
          {listing.location && <p className="text-xs text-gray-600">{listing.location}</p>}
        </div>
        <div className="shrink-0 rounded bg-blue-50 px-2 py-1 text-right">
          <p className="text-sm font-bold text-blue-900">
            {fit.score === null ? '—' : `${fit.score}%`}
          </p>
          <p className="text-[11px] text-blue-800">{t('jobs.fit')}</p>
        </div>
      </div>
      <p className="mt-2 text-xs text-gray-700">
        {t('jobs.confidence')}: {fit.confidenceScore}% ({t(`jobs.confidence.${fit.confidence}`)})
      </p>
      {matched.length > 0 && (
        <p className="mt-1 text-xs text-green-800">{t('jobs.matched')}: {matched.join(', ')}</p>
      )}
      {missing.length > 0 && (
        <p className="mt-1 text-xs text-amber-800">{t('jobs.notFound')}: {missing.join(', ')}</p>
      )}
      {fit.matchedDealBreakers.length > 0 && (
        <p className="mt-1 text-xs font-medium text-red-800">{t('jobs.dealBreakers')}: {fit.matchedDealBreakers.join(', ')}</p>
      )}
      <button
        type="button"
        className="mt-2 min-h-10 rounded border border-gray-400 bg-white px-3 py-2 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
        disabled={disabled}
        onClick={saved ? onRemove : onSave}
      >
        {saved ? t('jobs.remove') : t('jobs.saveListing')}
      </button>
    </article>
  );
}
